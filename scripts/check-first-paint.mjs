#!/usr/bin/env node
// First-paint guard for Can Return? (lightweight / on-device mandate).
//
// Parses the built dist/index.html and fails if any modulepreload or script
// reference points at the tf-*.js classifier chunk or the map-*.js Leaflet
// chunk. Those chunks are on-demand code (dynamic import()) and must not be
// in the critical path of a barcode check.
//
// Usage:
//   node scripts/check-first-paint.mjs              # built dist/index.html
//   npm run check:first-paint
//   npm run check:first-paint -- --url https://can-return.vercel.app
//   npm run check:first-paint -- --url https://preview-xyz.vercel.app
//
// With --url the same assertion runs against the deployed / (index.html), and
// the first-paint JS bytes are measured over the network. Exit code 1 on any
// violation.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  FORBIDDEN_CHUNK_RE,
  collectFirstPaintRefs,
  forbiddenFirstPaintRefs,
  pathOf,
} from "./lib/first-paint.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const INDEX_HTML = path.join(DIST, "index.html");
const TIMEOUT_MS = 8000;

function parseArgs(argv) {
  let url = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--url") url = argv[++i];
    else if (a.startsWith("--url=")) url = a.slice("--url=".length);
    else if (/^https?:\/\//i.test(a)) url = a;
  }
  return { url: url ? url.replace(/\/+$/, "") : null };
}

function fmtBytes(n) {
  if (n == null || Number.isNaN(n)) return "?";
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${(n / 1024).toFixed(2)} kB`;
}

async function fetchText(url) {
  const res = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { accept: "text/html,*/*" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const ct = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (ct !== "text/html" && ct !== "application/xhtml+xml") {
    throw new Error(`expected text/html, got ${ct || "(none)"}`);
  }
  return Buffer.from(await res.arrayBuffer()).toString("utf8");
}

/** Size of a first-paint asset, from dist/ or over the network. */
async function sizeOf(href, url) {
  const p = pathOf(href);
  if (!p.startsWith("/")) return { bytes: null, note: "not a root-relative asset" };

  if (!url) {
    try {
      return { bytes: fs.statSync(path.join(DIST, p.slice(1))).size, note: null };
    } catch {
      return { bytes: null, note: "file not found in dist/" };
    }
  }

  try {
    const res = await fetch(url + p, {
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: "*/*" },
    });
    const buf = Buffer.from(await res.arrayBuffer());
    const ct = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    // vercel.json rewrites unknown paths to /index.html with 200 text/html.
    if (ct === "text/html") return { bytes: null, note: "served index.html — asset missing" };
    return { bytes: buf.length, note: null };
  } catch (err) {
    return { bytes: null, note: `fetch failed: ${err?.message || err}` };
  }
}

async function main() {
  const { url } = parseArgs(process.argv.slice(2));
  const target = url ? `${url}/` : "dist/index.html";
  console.log(`check:first-paint target ${target}`);
  console.log(`forbidden first-paint chunks: ${FORBIDDEN_CHUNK_RE}`);

  let html;
  if (url) {
    html = await fetchText(url + "/");
  } else {
    if (!fs.existsSync(INDEX_HTML)) {
      console.error(`FAIL  ${INDEX_HTML} not found — run "npm run build" first`);
      process.exitCode = 1;
      return;
    }
    html = fs.readFileSync(INDEX_HTML, "utf8");
  }

  const refs = collectFirstPaintRefs(html);
  const errors = [];

  if (refs.filter((r) => r.kind === "script").length === 0) {
    errors.push("index.html has no <script src> reference — cannot verify the first paint");
  }

  let totalBytes = 0;
  let measured = true;
  const modulepreloads = [];

  for (const r of refs) {
    const { bytes, note } = await sizeOf(r.href, url);
    const bad = FORBIDDEN_CHUNK_RE.test(pathOf(r.href));
    if (r.kind === "modulepreload") modulepreloads.push(pathOf(r.href));
    if (bytes == null) measured = false;
    else totalBytes += bytes;

    console.log(
      `  ${bad ? "FAIL" : " ok "} ${r.kind.padEnd(13)} ${r.href}  ${
        bytes == null ? note || "size ?" : fmtBytes(bytes)
      }`,
    );

    if (bad) errors.push(`${r.kind} ${r.href} is an on-demand chunk and must not be preloaded on first paint`);
    if (note && note !== "served index.html — asset missing" && !bad) {
      errors.push(`${r.kind} ${r.href}: ${note}`);
    }
  }

  console.log(
    `first-paint JS: ${measured ? fmtBytes(totalBytes) : "unmeasured"} across ${refs.length} ref(s); ` +
      `modulepreload: ${modulepreloads.length ? modulepreloads.join(", ") : "(none)"}`,
  );

  const forbidden = forbiddenFirstPaintRefs(html);
  if (forbidden.length === 0 && errors.length === 0) {
    console.log(`PASS  ${refs.length} first-paint ref(s) checked, none is a map-*/tf-* chunk`);
  } else {
    console.log(`FAIL  ${errors.length} problem(s):`);
    for (const e of errors) console.log(`  - ${e}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`check:first-paint crashed: ${err?.stack || err}`);
  process.exitCode = 1;
});
