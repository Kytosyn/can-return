#!/usr/bin/env node
// Launcher for scripts/check-registry-import.ts.
//
// Node can't import the app's TypeScript sources directly (extensionless
// relative imports, JSX elsewhere), so bundle the check with esbuild — already
// installed as a Vite dependency — into a temp file, import it, and clean up.
//
// idb-keyval is swapped for an in-memory map during the check so the registry
// sync path (`syncEligibilityRegistry`) can be exercised without a browser; the
// stub is visible to the check as `globalThis.__CHECK_IDB__`.
//
//   npm run check:registry
//   node scripts/check-registry-import.mjs

import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const IDB_STUB = `
const map = new Map();
globalThis.__CHECK_IDB__ = map;
export const get = async (k) => map.get(k);
export const set = async (k, v) => { map.set(k, v); };
export const del = async (k) => { map.delete(k); };
export const keys = async () => Array.from(map.keys());
`;

const idbStubPlugin = {
  name: "idb-keyval-memory-stub",
  setup(b) {
    b.onResolve({ filter: /^idb-keyval$/ }, () => ({ path: "idb-keyval-stub", namespace: "idb-stub" }));
    b.onLoad({ filter: /.*/, namespace: "idb-stub" }, () => ({ contents: IDB_STUB, loader: "js" }));
  },
};

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const entry = join(root, "scripts", "check-registry-import.ts");
const outDir = await mkdtemp(join(tmpdir(), "can-return-registry-check-"));
const outfile = join(outDir, "check-registry-import.mjs");

try {
  await build({
    entryPoints: [entry],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node18",
    outfile,
    logLevel: "silent",
    plugins: [idbStubPlugin],
  });
  await import(pathToFileURL(outfile).href);
} catch (err) {
  console.error(`check:registry crashed: ${err?.stack || err}`);
  process.exitCode = 1;
} finally {
  await rm(outDir, { recursive: true, force: true });
}
