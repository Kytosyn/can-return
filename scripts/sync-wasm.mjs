#!/usr/bin/env node
// Regenerate the vendored public/zxing_reader.wasm from the pinned zxing-wasm
// devDependency and verify it against the reviewed sha256.
//
// src/lib/barcode/scanner.ts serves public/zxing_reader.wasm same-origin to
// the barcode-detector polyfill (iOS Safari / Firefox). The JS glue comes from
// node_modules/barcode-detector -> zxing-wasm, so glue and wasm must be cut
// from the same zxing-wasm release. This script:
//
//   1. refuses to overwrite an existing public/zxing_reader.wasm whose sha256
//      is not EXPECTED_SHA256 — exits 1 with expected vs actual hash, so a
//      corrupted or hand-edited vendored file is never silently replaced;
//   2. copies node_modules/zxing-wasm/dist/reader/zxing_reader.wasm to public/;
//   3. prints the sha256 and exits 1 if the installed zxing-wasm version or the
//      copied hash differs from the pinned values. A zxing-wasm bump therefore
//      fails loudly: review the new wasm, update EXPECTED_VERSION and
//      EXPECTED_SHA256 here, and commit both.
//
// Usage:
//   npm run sync:wasm
//   node scripts/sync-wasm.mjs

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Pinned zxing-wasm release that produced the checked-in wasm. Both values are
// part of the reviewed artifact: update them only together with the binary.
const EXPECTED_VERSION = "1.3.4";
const EXPECTED_SHA256 = "a500766d773a3d4865dd6024385f5cedf28152f4c052c01dff9f6e4e8ccee1ad";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkgDir = join(root, "node_modules", "zxing-wasm");
const sourcePath = join(pkgDir, "dist", "reader", "zxing_reader.wasm");
const destPath = join(root, "public", "zxing_reader.wasm");

function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function fail(message) {
  console.error(`sync-wasm: ${message}`);
  process.exit(1);
}

if (!existsSync(sourcePath)) {
  fail(`missing ${sourcePath}; run npm install first`);
}

const installedVersion = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")).version;

if (existsSync(destPath)) {
  const current = sha256(destPath);
  if (current !== EXPECTED_SHA256) {
    fail(
      `public/zxing_reader.wasm does not match the expected vendored artifact; refusing to overwrite.\n` +
        `  expected sha256: ${EXPECTED_SHA256}\n` +
        `  actual sha256:   ${current}\n` +
        `If the pinned package is intact, restore the file: git checkout -- public/zxing_reader.wasm\n` +
        `If zxing-wasm was deliberately bumped, review the new binary, update EXPECTED_VERSION and\n` +
        `EXPECTED_SHA256 in scripts/sync-wasm.mjs, remove public/zxing_reader.wasm, and re-run sync:wasm.`,
    );
  }
}

copyFileSync(sourcePath, destPath);
const actual = sha256(destPath);

const problems = [];
if (installedVersion !== EXPECTED_VERSION) {
  problems.push(`zxing-wasm version: expected ${EXPECTED_VERSION}, installed ${installedVersion}`);
}
if (actual !== EXPECTED_SHA256) {
  problems.push(`sha256: expected ${EXPECTED_SHA256}, actual ${actual}`);
}

if (problems.length) {
  fail(
    `public/zxing_reader.wasm has drifted from the pinned zxing-wasm artifact (new file copied for review):\n` +
      `  ${problems.join("\n  ")}\n` +
      `Update EXPECTED_VERSION / EXPECTED_SHA256 in scripts/sync-wasm.mjs and review the\n` +
      `public/zxing_reader.wasm diff, or reinstall zxing-wasm@${EXPECTED_VERSION}.`,
  );
}

console.log(`sync-wasm: public/zxing_reader.wasm synced from zxing-wasm@${installedVersion}`);
console.log(`sha256: ${actual}`);
