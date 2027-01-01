#!/usr/bin/env node
// Live verifier for the hardened /api/reports endpoint.
//
// Checks (all against the deployed site, default https://can-return.vercel.app):
//   1. GET returns a JSON array and no wildcard CORS header.
//   2. POST from a foreign Origin is rejected (403).
//   3. POST with no Origin at all is rejected (403).
//   4. POST from the site's own origin: id/createdAt are server-generated
//      (client-supplied values ignored), confirmations is gone, and the
//      description is capped at 200 chars. Then GET must return that report,
//      proving the private-store write and authenticated read paths work.
//   5. Invalid issue type is rejected (400).
//   6. Repeated same-origin POSTs eventually hit the rate limit (429).
//
// Note: this writes a handful of test reports (rvmId "check-api-test"), which
// the API prunes after 7 days. Run it sparingly — the rate limit is per IP.
//
// Usage:
//   node scripts/check-reports-api.mjs [base-url]

const DEFAULT_BASE = 'https://can-return.vercel.app';
const TIMEOUT_MS = 10000;

const base = (process.argv[2] || process.env.CHECK_LIVE_BASE || DEFAULT_BASE).replace(/\/+$/, '');
const api = `${base}/api/reports`;
const origin = new URL(base).origin;

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail });
}

function ctOf(res) {
  return (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
}

async function request(method, { body, headers } = {}) {
  const res = await fetch(api, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(headers || {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { res, data };
}

async function main() {
  console.log(`check:reports-api target ${api} (same-origin ${origin})`);

  // 1. GET
  {
    const { res, data } = await request('GET');
    const acao = res.headers.get('access-control-allow-origin');
    const ok = res.status === 200 && ctOf(res) === 'application/json' && Array.isArray(data) && acao !== '*';
    record('GET /api/reports is a JSON array, no wildcard CORS', ok, `status ${res.status}, array=${Array.isArray(data)}, ACAO=${acao ?? '(none)'}`);
  }

  // 2. Foreign origin POST
  {
    const { res, data } = await request('POST', {
      body: { rvmId: 'check-api-test', issue: 'full' },
      headers: { Origin: 'https://evil.example' },
    });
    const acao = res.headers.get('access-control-allow-origin');
    const ok = res.status === 403 && acao !== '*';
    record('POST from foreign Origin is rejected', ok, `status ${res.status}, error=${data?.error ?? '(none)'}, ACAO=${acao ?? '(none)'}`);
  }

  // 3. No Origin POST (non-browser client)
  {
    const { res } = await request('POST', { body: { rvmId: 'check-api-test', issue: 'full' } });
    record('POST without Origin is rejected', res.status === 403, `status ${res.status}`);
  }

  // 4. Same-origin POST with forged client fields
  let firstReport = null;
  {
    const forged = {
      id: 'client-forged-id',
      createdAt: '1999-01-01T00:00:00.000Z',
      confirmations: 999,
      rvmId: 'check-api-test',
      issue: 'slow',
      description: 'x'.repeat(250),
    };
    const before = Date.now();
    const { res, data } = await request('POST', { body: forged, headers: { Origin: origin } });
    firstReport = data;
    const idOk = typeof data?.id === 'string' && data.id !== forged.id && data.id.length > 0;
    const ts = data?.createdAt ? new Date(data.createdAt).getTime() : NaN;
    const createdAtOk = Number.isFinite(ts) && Math.abs(ts - before) < 120000 && data.createdAt !== forged.createdAt;
    const noConfirmations = data && !('confirmations' in data);
    const capped = typeof data?.description === 'string' && data.description.length === 200;
    const ok = res.status === 201 && idOk && createdAtOk && noConfirmations && capped;
    record(
      'POST same-origin gets server id/createdAt, no confirmations, 200-char cap',
      ok,
      `status ${res.status}, id=${data?.id}, createdAt=${data?.createdAt}, confirmations=${data && 'confirmations' in data ? data.confirmations : '(absent)'}, descLen=${data?.description?.length}`,
    );
  }

  // 4b. The report written in step 4 is readable back through GET, which
  // exercises the authenticated private-store read path end to end.
  {
    if (!firstReport?.id) {
      record('POSTed report is returned by GET /api/reports', false, 'no report id from step 4 (POST did not return 201)');
    } else {
      const { res, data } = await request('GET');
      const found = Array.isArray(data) && data.some((r) => r && r.id === firstReport.id);
      record('POSTed report is returned by GET /api/reports', res.status === 200 && found, `status ${res.status}, id ${firstReport.id} found=${found}`);
    }
  }

  // 5. Invalid issue
  {
    const { res } = await request('POST', {
      body: { rvmId: 'check-api-test', issue: 'not-an-issue' },
      headers: { Origin: origin },
    });
    record('POST with invalid issue is rejected', res.status === 400, `status ${res.status}`);
  }

  // 6. Rate limit: keep posting until 429 (should arrive within a few tries)
  {
    let saw429 = false;
    let retryAfter = null;
    let attempts = 0;
    for (let i = 0; i < 10 && !saw429; i++) {
      attempts++;
      const { res } = await request('POST', {
        body: { rvmId: 'check-api-test', issue: 'other', description: 'rate limit probe' },
        headers: { Origin: origin },
      });
      if (res.status === 429) {
        saw429 = true;
        retryAfter = res.headers.get('retry-after');
      }
    }
    record('Repeated POSTs hit the rate limit (429 + Retry-After)', saw429 && !!retryAfter, `saw 429 after ${attempts} attempt(s), Retry-After=${retryAfter ?? '(none)'}`);
  }

  const failed = results.filter((r) => !r.ok);
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name} — ${r.detail}`);
  }
  console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
  if (firstReport?.id) console.log(`sample report id: ${firstReport.id}`);
  if (failed.length) {
    console.log('FAILED CHECKS:');
    for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`check:reports-api crashed: ${err?.stack || err}`);
  process.exitCode = 1;
});
