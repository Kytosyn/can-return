#!/usr/bin/env node
// i18n parity gate: every locale must have exactly the same leaf key set as
// en.json, with no empty values. Fails (exit 1) listing missing and extra keys
// per locale; prints the shared key count on success.
//
//   npm run check:i18n
//   node scripts/check-i18n.mjs

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const localeDir = join(root, "src", "i18n", "locales");
const REFERENCE = "en";
const LOCALES = ["en", "zh", "ms", "ta"];

/** Flatten nested objects to dotted leaf keys. */
function flatten(obj, prefix = "", out = new Map()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      flatten(v, key, out);
    } else {
      out.set(key, v);
    }
  }
  return out;
}

const leaves = new Map();
for (const locale of LOCALES) {
  let json;
  try {
    json = JSON.parse(readFileSync(join(localeDir, `${locale}.json`), "utf8"));
  } catch (err) {
    console.error(`check:i18n FAILED — could not read/parse ${locale}.json: ${err.message}`);
    process.exit(1);
  }
  leaves.set(locale, flatten(json));
}

const ref = leaves.get(REFERENCE);
let failed = false;
const problems = [];

for (const locale of LOCALES) {
  if (locale === REFERENCE) continue;
  const cur = leaves.get(locale);
  const missing = [...ref.keys()].filter((k) => !cur.has(k)).sort();
  const extra = [...cur.keys()].filter((k) => !ref.has(k)).sort();
  if (missing.length) {
    failed = true;
    problems.push(`  ${locale}.json missing ${missing.length} key(s) present in ${REFERENCE}: ${missing.join(", ")}`);
  }
  if (extra.length) {
    failed = true;
    problems.push(`  ${locale}.json has ${extra.length} extra key(s) not in ${REFERENCE}: ${extra.join(", ")}`);
  }
}

for (const locale of LOCALES) {
  const empty = [...leaves.get(locale).entries()]
    .filter(([, v]) => typeof v !== "string" || v.trim() === "")
    .map(([k]) => k)
    .sort();
  if (empty.length) {
    failed = true;
    problems.push(`  ${locale}.json has ${empty.length} empty/non-string value(s): ${empty.join(", ")}`);
  }
}

if (failed) {
  console.error("check:i18n FAILED — locale key sets differ from en.json or contain empty values:");
  for (const p of problems) console.error(p);
  process.exit(1);
}

console.log(`check:i18n OK — ${ref.size} keys in all ${LOCALES.length} locales (${LOCALES.join(", ")})`);
