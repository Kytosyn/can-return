#!/usr/bin/env node
// Service-worker precache gate: /bcrs-products.json must never be precached.
//
// The replaceable product registry (`public/bcrs-products.json`) is fetched at
// runtime (NetworkFirst, cache "bcrs-registry") so a bumped `version` reaches
// installed PWAs. If it lands in the Workbox precache manifest, the precache
// route answers before the network and the registry on a device can only
// change with a full redeploy — the "drop a real registry file, bump the
// version, no code change" promise silently breaks. See vite.config.ts
// (workbox.globIgnores + runtimeCaching) and src/lib/eligibility/sync.ts.
//
//   npm run build && npm run check:precache
//   node scripts/check-precache.mjs [path/to/sw.js]
//
// Exits non-zero when dist/sw.js is missing, the precache manifest cannot be
// located, the manifest contains bcrs-products.json, or the NetworkFirst
// runtime route for the registry is gone.

import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REGISTRY_FILE = "bcrs-products.json";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const swPath = process.argv[2] ? resolve(process.argv[2]) : join(root, "dist", "sw.js");

function fail(message) {
  console.error(`check:precache FAILED — ${message}`);
  process.exit(1);
}

let sw;
try {
  sw = await readFile(swPath, "utf8");
} catch (err) {
  fail(`cannot read ${swPath} (${err?.code || err?.message || err}); run \`npm run build\` first`);
}

/** Return the text of the first `[...]` argument to `precacheAndRoute(`, string-aware. */
function extractManifest(source) {
  const call = source.indexOf("precacheAndRoute(");
  if (call < 0) return null;
  const start = source.indexOf("[", call);
  if (start < 0) return null;
  let depth = 0;
  let quote = null;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (ch === "\\") {
        i += 1; // skip escaped char
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
    } else if (ch === "[") {
      depth += 1;
    } else if (ch === "]") {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  return null;
}

const manifest = extractManifest(sw);
if (!manifest) fail(`no precacheAndRoute([...]) manifest found in ${swPath}`);

// Workbox emits entries as {url:"…",revision:"…"} (minified) or {url: '…', …}.
const urls = [...manifest.matchAll(/url:\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
const entries = [...manifest.matchAll(/\{[^{}]*\}/g)].length;

if (urls.length === 0) fail(`precache manifest in ${swPath} has no url entries (unexpected format)`);

const offenders = urls.filter((u) =>
  decodeURIComponent(u).toLowerCase().includes(REGISTRY_FILE),
);
if (offenders.length > 0) {
  fail(
    `${REGISTRY_FILE} is in the precache manifest (${offenders.join(", ")}). ` +
      `Keep it out of the precache: workbox.globIgnores must exclude it in vite.config.ts.`,
  );
}

// The registry must instead be served through a NetworkFirst runtime route.
// Minified Workbox emits something like:
//   registerRoute(/\/bcrs-products\.json$/,new e.NetworkFirst({cacheName:"bcrs-registry",…}),"GET")
const runtimeRoute = /registerRoute\(\s*[^,\n]*bcrs-products[^,\n]*,\s*new\s+[\w$.]*NetworkFirst\(/.test(
  sw,
);
const cacheName = /cacheName:\s*"bcrs-registry"/.test(sw);
if (!runtimeRoute || !cacheName) {
  fail(
    `the runtime route for /${REGISTRY_FILE} is missing from ${swPath} ` +
      `(NetworkFirst handler: ${runtimeRoute ? "ok" : "missing"}, ` +
      `cache "bcrs-registry": ${cacheName ? "ok" : "missing"}). ` +
      `Restore the runtimeCaching entry in vite.config.ts.`,
  );
}

console.log(
  `check:precache OK — ${swPath}: ${entries} precache entries, ` +
    `no ${REGISTRY_FILE} in precacheAndRoute, NetworkFirst route (cache "bcrs-registry") present`,
);
