#!/usr/bin/env node
// Live deploy verifier for Can Return?.
//
// vercel.json rewrites /(.*) -> /index.html, so any MISSING asset answers
// HTTP 200 with content-type text/html. Status-code checks cannot see that.
// This script therefore asserts content types and payload shapes, not statuses.
//
// Usage:
//   node scripts/check-live.mjs [base-url]
//   npm run check:live
//   npm run check:live -- https://preview-xyz.vercel.app
// Default base URL: https://can-return.vercel.app (override also via CHECK_LIVE_BASE).

import { collectFirstPaintRefs, forbiddenFirstPaintRefs } from "./lib/first-paint.mjs";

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

async function main() {
  console.log(`check:live target ${base}`);
  const started = Date.now();

  // 1. Root document.
  await expectAsset('GET /', '/', { wantCt: 'text/html', wantCtLabel: 'text/html' });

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

    // 6a. First-paint contract: index.html must not modulepreload/script-tag
    //     the tf.js classifier chunk or the Leaflet map chunk — both are
    //     on-demand code (see scripts/check-first-paint.mjs for the built dist).
    const firstPaintRefs = collectFirstPaintRefs(html);
    const forbidden = forbiddenFirstPaintRefs(html);
    if (forbidden.length === 0) {
      record(
        'index.html first paint (no map-*/tf-* chunk)',
        true,
        `${firstPaintRefs.length} ref(s) checked` +
          (firstPaintRefs.length === 0 ? ' — index.html exposed no refs?!' : ''),
      );
    } else {
      record(
        'index.html first paint (no map-*/tf-* chunk)',
        false,
        `forbidden first-paint refs: ${forbidden.map((r) => `${r.kind} ${r.href}`).join(', ')}`,
      );
    }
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
