#!/usr/bin/env node
// Validator for a product registry JSON file: `npm run validate:registry -- <path>`.
//
// Node can't import the app's TypeScript sources directly (extensionless
// relative imports, JSX elsewhere), so bundle scripts/validate-registry.ts with
// esbuild — already installed as a Vite dependency — into a temp file, import
// it, and clean up. The bundled entry reads the path from process.argv and runs
// the real `parseRegistryFile()` that Settings → Load product registry uses, so
// a curator can check a file before pushing it to a phone. Read-only: nothing
// is installed or written.
//
//   npm run validate:registry -- examples/registry.sample.json
//   node scripts/validate-registry.mjs path/to/registry.json

import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const entry = join(root, "scripts", "validate-registry.ts");
const outDir = await mkdtemp(join(tmpdir(), "can-return-registry-validate-"));
const outfile = join(outDir, "validate-registry.mjs");

try {
  await build({
    entryPoints: [entry],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node18",
    outfile,
    logLevel: "silent",
  });
  await import(pathToFileURL(outfile).href);
} catch (err) {
  console.error(`validate:registry crashed: ${err?.stack || err}`);
  process.exitCode = 1;
} finally {
  await rm(outDir, { recursive: true, force: true });
}
