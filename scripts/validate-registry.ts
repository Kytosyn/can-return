/**
 * CLI body for `npm run validate:registry -- <path>` (run through
 * scripts/validate-registry.mjs, which bundles this file with esbuild because
 * Node can't import the TypeScript sources).
 *
 * Runs the real `parseRegistryFile()` (src/lib/eligibility/import.ts) — the same
 * parser Settings → Load product registry uses — on one file and reports the
 * outcome, so a curator can check a registry before loading it on a phone.
 * Read-only: nothing is saved and no registry is installed.
 */
import { readFile } from "node:fs/promises";
import { parseRegistryFile } from "../src/lib/eligibility/import";

const target = process.argv[2];

function refused(file: string, code: string, message: string, detail?: string): void {
  console.error(`REFUSED  ${file}`);
  console.error(`  code:    ${code}`);
  if (detail) console.error(`  detail:  ${detail}`);
  console.error(`  message: ${message}`);
  process.exitCode = 1;
}

if (!target) {
  console.error("Usage: npm run validate:registry -- <path-to-registry.json>");
  console.error("Example: npm run validate:registry -- examples/registry.sample.json");
  process.exitCode = 1;
} else {
  let text: string | null = null;
  try {
    text = await readFile(target, "utf8");
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    // Same code the Settings import uses when the browser can't read a file.
    refused(target, "unreadable", "That file could not be read, so nothing was changed.", detail);
  }

  if (text !== null) {
    const outcome = parseRegistryFile(text);
    if (outcome.ok) {
      console.log(`OK  ${target}`);
      console.log(`  version:    ${outcome.db.version}`);
      console.log(`  source:     ${outcome.db.source}`);
      console.log(`  entries:    ${outcome.db.entries.length}`);
      console.log(`  invalid rows skipped: ${outcome.invalidRows}`);
      if (outcome.invalidRows > 0) {
        console.log(
          "  note: the import loads the valid rows and skips the invalid ones; fix the skipped rows if they were not meant to be dropped.",
        );
      }
    } else {
      refused(target, outcome.code, outcome.message, outcome.detail);
    }
  }
}
