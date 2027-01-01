// Bundle + precache budget gate (Polish stage, t_6cdc0d30).
//
// Runs after `npm run build` (CI: the step after the build) and asserts the
// budgets the app is expected to hold, so a regression like re-preloading the
// TF.js classifier on first paint fails the build instead of shipping:
//
//   1. index.html must not modulepreload any file larger than
//      FIRST_PAINT_PRELOAD_MAX_BYTES (only the tiny CommonJS helper chunk is
//      allowed; the TF.js classifier and Leaflet must stay off first paint).
//   2. Entry JS and CSS raw+gzip budgets.
//   3. The service-worker precache must stay under PRECACHE_MAX_BYTES, must
//      contain the offline essentials (shell, rvm snapshot, starter registry,
//      zxing wasm) and must NOT contain the classifier chunk.
//   4. The classifier chunk exists (>= 1.5 MB) and is fetched only on demand.
//
// Usage: npm run build && npm run check:bundle
// Exit code 0 = all budgets hold; 1 = at least one failed.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, "..");
const DIST = path.join(REPO, "dist");

const KiB = 1024;
const BUDGETS = {
  FIRST_PAINT_PRELOAD_MAX_BYTES: 16 * KiB, // cjs helper is ~0.7 kB
  ENTRY_JS_MAX_BYTES: 400 * KiB, // raw; measured 375.7 KiB after the polish split
  ENTRY_JS_MAX_GZIP_BYTES: 140 * KiB, // measured 118 KiB gzip
  CSS_MAX_BYTES: 60 * KiB, // all emitted CSS together (42.2 KiB)
  PRECACHE_MAX_BYTES: 2200 * KiB, // 2,047 KiB; was 3,938 KiB with the classifier chunk
  CLASSIFIER_MIN_BYTES: 1500 * KiB, // the chunk must exist and stay on demand (1,908 KiB)
};

const results = [];
const record = (ok, label, detail) => {
  results.push({ ok, label, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
};
const bytes = (n) => `${(n / KiB).toFixed(2)} KiB`;

if (!fs.existsSync(path.join(DIST, "index.html"))) {
  console.error("dist/index.html not found — run `npm run build` first");
  process.exit(1);
}

const html = fs.readFileSync(path.join(DIST, "index.html"), "utf8");
const assetSize = (href) => {
  const file = path.join(DIST, href.replace(/^\//, ""));
  return fs.existsSync(file) ? fs.statSync(file).size : null;
};

// --- 1. first paint: no big modulepreload ---------------------------------
const preloads = [...html.matchAll(/<link rel="modulepreload"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
record(
  !/@tensorflow|classifier-|map-|NearbyPage-/.test(preloads.join(" ")),
  "index.html modulepreloads no classifier / map chunk",
  preloads.length ? preloads.join(" ") : "(none)",
);
for (const href of preloads) {
  const size = assetSize(href);
  record(
    size !== null && size <= BUDGETS.FIRST_PAINT_PRELOAD_MAX_BYTES,
    `modulepreload ${href} <= ${bytes(BUDGETS.FIRST_PAINT_PRELOAD_MAX_BYTES)}`,
    size === null ? "missing file" : bytes(size),
  );
}

// --- 2. entry JS + CSS budgets -------------------------------------------
const entryMatch = html.match(/<script type="module"[^>]*src="([^"]+)"/);
if (!entryMatch) {
  record(false, "index.html has a module entry script", "not found");
} else {
  const entry = entryMatch[1];
  const raw = assetSize(entry);
  const gzip = zlib.gzipSync(fs.readFileSync(path.join(DIST, entry.replace(/^\//, "")))).length;
  record(raw <= BUDGETS.ENTRY_JS_MAX_BYTES, `entry JS ${entry} <= ${bytes(BUDGETS.ENTRY_JS_MAX_BYTES)}`, bytes(raw));
  record(gzip <= BUDGETS.ENTRY_JS_MAX_GZIP_BYTES, "entry JS gzip <= budget", `${bytes(gzip)} gzip`);
}

const cssFiles = fs.readdirSync(path.join(DIST, "assets")).filter((f) => f.endsWith(".css"));
const cssTotal = cssFiles.reduce((acc, f) => acc + fs.statSync(path.join(DIST, "assets", f)).size, 0);
record(cssTotal <= BUDGETS.CSS_MAX_BYTES, `CSS total <= ${bytes(BUDGETS.CSS_MAX_BYTES)}`, `${bytes(cssTotal)} in ${cssFiles.length} file(s)`);

// --- 3. service-worker precache ------------------------------------------
const swPath = path.join(DIST, "sw.js");
if (!fs.existsSync(swPath)) {
  record(false, "dist/sw.js exists", "missing");
} else {
  const sw = fs.readFileSync(swPath, "utf8");
  // Workbox generateSW emits {url:"...",revision:...} entries in precacheAndRoute.
  const urls = [...sw.matchAll(/url:"([^"]+)"/g)].map((m) => m[1]);
  let total = 0;
  let classifierInPrecache = false;
  for (const url of urls) {
    const file = path.join(DIST, url);
    if (fs.existsSync(file)) total += fs.statSync(file).size;
    if (/^assets\/classifier-.*\.js$/.test(url)) classifierInPrecache = true;
  }
  record(!classifierInPrecache, "classifier chunk is NOT in the service-worker precache", classifierInPrecache ? "found" : "absent");
  record(total <= BUDGETS.PRECACHE_MAX_BYTES, `precache total <= ${bytes(BUDGETS.PRECACHE_MAX_BYTES)}`, `${bytes(total)} across ${urls.length} entries`);
  for (const required of ["index.html", "rvm-locations.json", "bcrs-products.json", "zxing_reader.wasm"]) {
    record(urls.includes(required), `precache keeps the offline essential ${required}`, "");
  }
}

// --- 4. the classifier chunk still exists, and is lazy -------------------
const classifier = fs.readdirSync(path.join(DIST, "assets")).find((f) => /^classifier-.*\.js$/.test(f));
if (!classifier) {
  record(false, "classifier chunk is emitted", "no dist/assets/classifier-*.js");
} else {
  const size = fs.statSync(path.join(DIST, "assets", classifier)).size;
  record(size >= BUDGETS.CLASSIFIER_MIN_BYTES, `classifier chunk ${classifier} >= ${bytes(BUDGETS.CLASSIFIER_MIN_BYTES)} (on demand)`, bytes(size));
}

// --- summary --------------------------------------------------------------
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
console.log(
  JSON.stringify({
    entry_js_kib: Number((assetSize(entryMatch?.[1] ?? "") / KiB).toFixed(2)),
    css_kib: Number((cssTotal / KiB).toFixed(2)),
    classifier_kib: classifier ? Number((fs.statSync(path.join(DIST, "assets", classifier)).size / KiB).toFixed(2)) : null,
    modulepreloads: preloads,
  }),
);
process.exit(failed.length === 0 ? 0 : 1);
