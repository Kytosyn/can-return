#!/usr/bin/env node
// Live deploy verifier for Can Return?.
//
// vercel.json rewrites ONLY the app routes (src/router.tsx: /, /nearby,
// /settings) to /index.html. Everything else — missing assets, /robots.txt,
// unknown paths, unmatched /api/* — is answered by the static handler, so a
// missing asset is a real 404 and never a 200 app shell. This script asserts
// statuses, content types and payload shapes: a 200 text/html answer is only
// accepted where an HTML page is expected (the shell for an app route, the
// noindex 404 page for an unknown path).
//
// Usage:
//   node scripts/check-live.mjs [base-url]
//   npm run check:live
//   npm run check:live -- https://preview-xyz.vercel.app
// Default base URL: https://can-return.vercel.app (override also via CHECK_LIVE_BASE).

const DEFAULT_BASE = 'https://can-return.vercel.app';
const TIMEOUT_MS = 8000;
const MIN_ICON_BYTES = 2 * 1024;
const MIN_RVM_LOCATIONS = 1000;

const base = (process.argv[2] || process.env.CHECK_LIVE_BASE || DEFAULT_BASE).replace(/\/+$/, '');

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail });
}

function ctOf(res) {
  return (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
}

function isHtml(ct) {
  return ct === 'text/html' || ct === 'application/xhtml+xml';
}

async function get(path) {
  const url = base + path;
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { accept: '*/*' },
  });
  const buf = Buffer.from(await res.arrayBuffer());
  return { url, res, buf, ct: ctOf(res) };
}

function describe(r) {
  return `${r.res.status} ${r.ct || '(no content-type)'} (${r.buf.length} B)`;
}

// Assert a single asset path returns the expected content type and status.
async function expectAsset(label, path, opts) {
  const { wantCt, wantCtLabel, test } = opts;
  let r;
  try {
    r = await get(path);
  } catch (err) {
    record(label, false, `request failed: ${err?.message || err}`);
    return null;
  }
  if (r.res.status !== 200) {
    record(label, false, `expected 200, got ${describe(r)}`);
    return r;
  }
  if (wantCt) {
    const ok = typeof wantCt === 'function' ? wantCt(r.ct) : r.ct === wantCt;
    if (!ok) {
      record(label, false, `expected content-type ${wantCtLabel || wantCt}, got ${describe(r)}`);
      return r;
    }
  }
  if (test) {
    let problem = null;
    try {
      problem = test(r);
    } catch (err) {
      problem = `payload check threw: ${err?.message || err}`;
    }
    if (problem) {
      record(label, false, `${problem} — ${describe(r)}`);
      return r;
    }
  }
  record(label, true, describe(r));
  return r;
}

// Assert a path answers with an exact status code (used for 404s and to prove
// the SPA rewrite does not swallow unknown paths or /api/*).
async function expectStatus(label, path, wantStatus, opts = {}) {
  let r;
  try {
    r = await get(path);
  } catch (err) {
    record(label, false, `request failed: ${err?.message || err}`);
    return null;
  }
  if (r.res.status !== wantStatus) {
    record(label, false, `expected ${wantStatus}, got ${describe(r)}`);
    return r;
  }
  if (opts.test) {
    let problem = null;
    try {
      problem = opts.test(r);
    } catch (err) {
      problem = `payload check threw: ${err?.message || err}`;
    }
    if (problem) {
      record(label, false, `${problem} — ${describe(r)}`);
      return r;
    }
  }
  record(label, true, describe(r));
  return r;
}

async function main() {
  console.log(`check:live target ${base}`);
  const started = Date.now();

  // 1. Root document.
  await expectAsset('GET /', '/', {
    wantCt: 'text/html',
    wantCtLabel: 'text/html',
    test: (r) => (r.buf.toString('utf8').includes('id="root"') ? null : 'not the app shell'),
  });

  // 1a. Every other app route answers with the shell (vercel.json rewrites the
  //     routes in src/router.tsx; src/router.test.ts keeps the two in sync).
  for (const route of ['/nearby', '/settings']) {
    await expectAsset(`SPA route ${route}`, route, {
      wantCt: 'text/html',
      wantCtLabel: 'text/html',
      test: (r) => (r.buf.toString('utf8').includes('id="root"') ? null : 'not the app shell'),
    });
  }

  // 1b. Unknown paths are real 404s with the noindex 404 page — not a 200 app
  //     shell (the soft-404 the old catch-all rewrite produced).
  for (const unknown of ['/nope-12345', '/nearby/nope-12345']) {
    await expectStatus(`unknown path ${unknown} -> 404`, unknown, 404, {
      test: (r) => {
        const body = r.buf.toString('utf8');
        if (body.includes('id="root"')) return 'served the app shell (soft 404)';
        if (!/<meta name="robots" content="noindex"/.test(body)) return 'no noindex meta';
        return null;
      },
    });
  }

  // 1c. /api/* is not rewritten to the app shell: an unmatched API path is a
  //     404 from the function layer, never index.html.
  await expectStatus('/api/* is not swallowed by the SPA rewrite', '/api/nope-12345', 404, {
    test: (r) => (r.buf.toString('utf8').includes('id="root"') ? 'served the app shell' : null),
  });

  // 1d. Crawler files: robots.txt as text/plain with the API disallowed and a
  //     sitemap pointer; sitemap.xml as XML listing the app root.
  await expectAsset('GET /robots.txt', '/robots.txt', {
    wantCt: 'text/plain',
    wantCtLabel: 'text/plain',
    test: (r) => {
      const body = r.buf.toString('utf8');
      if (!/^User-agent: \*$/m.test(body)) return 'no User-agent: *';
      if (!/^Disallow: \/api\/$/m.test(body)) return 'does not disallow /api/';
      if (!/^Sitemap: https?:\/\/\S+\/sitemap\.xml$/m.test(body)) return 'no Sitemap line';
      return null;
    },
  });
  await expectAsset('GET /sitemap.xml', '/sitemap.xml', {
    wantCt: (ct) => ct === 'application/xml' || ct === 'text/xml',
    wantCtLabel: 'application/xml',
    test: (r) => {
      const body = r.buf.toString('utf8');
      if (!body.includes('<urlset')) return 'no <urlset>';
      if (!/<loc>https?:\/\/[^<]+\/<\/loc>/.test(body)) return 'no <loc> entry for the app root';
      return null;
    },
  });

  // 2. Web app manifest + every icon it advertises.
  let manifest = null;
  const manifestRes = await expectAsset('GET /manifest.json', '/manifest.json', {
    wantCt: 'application/json',
    wantCtLabel: 'application/json',
    test: (r) => {
      try {
        manifest = JSON.parse(r.buf.toString('utf8'));
      } catch (err) {
        return `does not parse as JSON (${err.message})`;
      }
      if (!Array.isArray(manifest.icons) || manifest.icons.length === 0) {
        return 'manifest has no icons[] entries';
      }
      return null;
    },
  });
  if (!manifestRes || !manifest) {
    record('manifest icons', false, 'skipped: /manifest.json is not a valid manifest');
  } else {
    for (const icon of manifest.icons) {
      const src = typeof icon?.src === 'string' ? icon.src : '';
      if (!src.startsWith('/')) {
        record(`manifest icon ${src || '(missing src)'}`, false, 'icon src is not a root-relative path');
        continue;
      }
      await expectAsset(`manifest icon ${src}`, src, {
        wantCt: (ct) => ct.startsWith('image/'),
        wantCtLabel: 'image/*',
        test: (r) => (r.buf.length > MIN_ICON_BYTES ? null : `icon is ${r.buf.length} B, expected > ${MIN_ICON_BYTES} B`),
      });
    }
  }

  // 3. Favicon.
  await expectAsset('GET /icons/favicon.svg', '/icons/favicon.svg', {
    wantCt: (ct) => ct === 'image/svg+xml',
    wantCtLabel: 'image/svg+xml',
  });

  // 4. Bundled RVM locations dataset.
  await expectAsset('GET /rvm-locations.json', '/rvm-locations.json', {
    wantCt: 'application/json',
    wantCtLabel: 'application/json',
    test: (r) => {
      let data;
      try {
        data = JSON.parse(r.buf.toString('utf8'));
      } catch (err) {
        return `does not parse as JSON (${err.message})`;
      }
      const locations = Array.isArray(data?.locations) ? data.locations : null;
      if (!locations) return 'payload has no locations[] array';
      if (locations.length < MIN_RVM_LOCATIONS) {
        return `locations.length is ${locations.length}, expected >= ${MIN_RVM_LOCATIONS}`;
      }
      // The Nearby header shows this capture date; without it the UI cannot
      // say how old the snapshot is.
      if (typeof data.scrapedAt !== 'string' || !data.scrapedAt || Number.isNaN(Date.parse(data.scrapedAt))) {
        return `scrapedAt is missing or not an ISO timestamp (got ${JSON.stringify(data.scrapedAt)})`;
      }
      if (data.count !== locations.length) {
        return `count is ${JSON.stringify(data.count)} but locations.length is ${locations.length}`;
      }
      return null;
    },
  });

  // 5. Reports API.
  await expectAsset('GET /api/reports', '/api/reports', {
    wantCt: 'application/json',
    wantCtLabel: 'application/json',
    test: (r) => {
      let data;
      try {
        data = JSON.parse(r.buf.toString('utf8'));
      } catch (err) {
        return `does not parse as JSON (${err.message})`;
      }
      return Array.isArray(data) ? null : 'payload is not a JSON array';
    },
  });

  // 6. Every other asset path referenced by the live index.html (apple-touch-icon,
  //    hashed JS/CSS bundles, etc.) must resolve to a non-HTML content type.
  const indexRes = await get('/').catch(() => null);
  if (!indexRes) {
    record('index.html asset paths', false, 'could not fetch / to discover asset paths');
  } else {
    const paths = new Set();
    const html = indexRes.buf.toString('utf8');
    for (const m of html.matchAll(/(?:href|src)\s*=\s*"([^"]+)"/g)) {
      const p = m[1];
      if (!p.startsWith('/') || p.startsWith('//')) continue;
      paths.add(p);
    }
    const alreadyChecked = new Set(['/manifest.json', '/icons/favicon.svg']);
    if (manifest?.icons) for (const i of manifest.icons) if (i?.src) alreadyChecked.add(i.src);
    const extra = [...paths].filter((p) => !alreadyChecked.has(p)).sort();
    if (extra.length === 0) {
      record('index.html asset paths', false, 'no local asset paths found in index.html');
    }
    for (const path of extra) {
      await expectAsset(`index.html asset ${path}`, path, {
        wantCt: (ct) => !isHtml(ct),
        wantCtLabel: 'non-HTML',
        test: (r) => (r.buf.length > 0 ? null : 'empty body'),
      });
    }
  }

  const failed = results.filter((r) => !r.ok);
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name} — ${r.detail}`);
  }
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`\n${results.length - failed.length} passed, ${failed.length} failed in ${elapsed}s`);
  if (failed.length) {
    console.log('FAILED CHECKS:');
    for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`check:live crashed: ${err?.stack || err}`);
  process.exitCode = 1;
});
