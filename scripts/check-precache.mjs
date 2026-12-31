#!/usr/bin/env node
/**
 * Guard the PWA install payload.
 *
 * The offline shell (index.html, app JS/CSS, manifest, icons, rvm-locations.json,
 * registerSW.js) must stay precached, but heavy optional chunks must not be:
 *   - assets/tf-*.js       (MobileNet/tf.js classifier, loaded on Identify)
 *   - assets/map-*.js      (Leaflet map chunk)
 *   - assets/mapbox-gl-*   (legacy Mapbox GL chunk)
 *   - zxing_reader.wasm    (barcode polyfill wasm)
 * Those are served by runtimeCaching routes in dist/sw.js instead.
 *
 * Exits non-zero if any forbidden file is back in `precacheAndRoute`, if a URL is
 * listed twice, if a required shell file is missing, or if the precache total
 * exceeds 1.5 MiB.
 */
import { readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const dist = join(root, "dist");
const sw = readFileSync(join(dist, "sw.js"), "utf8");

const match = sw.match(/precacheAndRoute\(\[([\s\S]*?)\]\s*,\s*\{/);
if (!match) {
  console.error("check:precache FAIL — could not find precacheAndRoute([...]) in dist/sw.js");
  process.exit(1);
}

const entries = [...match[1].matchAll(/\{url:"([^"]+)"/g)].map((m) => m[1]);
if (entries.length === 0) {
  console.error("check:precache FAIL — precache manifest is empty");
  process.exit(1);
}

const forbidden = [
  { label: "tf classifier chunk", re: /(^|\/)assets\/tf-[^/]+\.js$/ },
  { label: "leaflet map chunk", re: /(^|\/)assets\/map-[^/]+\.js$/ },
  { label: "mapbox-gl chunk", re: /(^|\/)assets\/mapbox-gl-[^/]+\.js$/ },
  { label: "zxing wasm", re: /(^|\/)zxing_reader\.wasm$/ },
];
const offenders = entries.filter((u) => forbidden.some((f) => f.re.test(u)));

const seen = new Set();
const duplicates = [];
for (const u of entries) {
  if (seen.has(u)) duplicates.push(u);
  seen.add(u);
}

const required = [
  { label: "index.html", re: /^index\.html$/ },
  { label: "app entry js", re: /^assets\/index-[^/]+\.js$/ },
  { label: "app css", re: /^assets\/index-[^/]+\.css$/ },
  { label: "manifest.json", re: /^manifest\.json$/ },
  { label: "registerSW.js", re: /^registerSW\.js$/ },
  { label: "rvm-locations.json", re: /^rvm-locations\.json$/ },
  { label: "icon 192", re: /^icons\/icon-192\.png$/ },
  { label: "icon 512", re: /^icons\/icon-512\.png$/ },
  { label: "icon 512 maskable", re: /^icons\/icon-512-maskable\.png$/ },
];
const missing = required.filter((r) => !entries.some((u) => r.re.test(u)));

let totalBytes = 0;
const missingFiles = [];
for (const u of entries) {
  try {
    totalBytes += statSync(join(dist, u.replace(/^\//, ""))).size;
  } catch {
    missingFiles.push(u);
  }
}
const limit = 1536 * 1024; // 1.5 MiB

let failed = false;
const fail = (msg) => {
  console.error(`check:precache FAIL — ${msg}`);
  failed = true;
};

if (offenders.length) fail(`forbidden on-demand files are precached: ${offenders.join(", ")}`);
if (duplicates.length) fail(`duplicate precache entries: ${[...new Set(duplicates)].join(", ")}`);
if (missing.length) fail(`required shell files missing from precache: ${missing.map((m) => m.label).join(", ")}`);
if (missingFiles.length) fail(`precached files missing on disk: ${missingFiles.join(", ")}`);
if (totalBytes > limit) fail(`precache total ${(totalBytes / 1024).toFixed(2)} KiB exceeds ${(limit / 1024).toFixed(0)} KiB budget`);

if (failed) process.exit(1);

console.log(
  `check:precache OK — ${entries.length} entries, ${(totalBytes / 1024).toFixed(2)} KiB ` +
    `(budget ${(limit / 1024).toFixed(0)} KiB); tf/map/mapbox-gl/zxing excluded`,
);
