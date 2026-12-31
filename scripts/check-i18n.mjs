#!/usr/bin/env node
// Locale parity gate (npm run check:i18n).
//
// Every locale under src/i18n/locales must carry exactly the same flattened key
// set as en, with no empty values and the same {{parameter}} names per key.
// A missing translation, a stray key only one locale has, or a translation
// that drops a placeholder all fail the check.
//
// Usage:
//   npm run check:i18n
//   node scripts/check-i18n.mjs [locales-dir]

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_DIR = join(ROOT, "src", "i18n", "locales");
const BASE_LOCALE = "en";

const dir = resolve(process.argv[2] || DEFAULT_DIR);

function flatten(value, prefix = "", out = {}) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) {
      flatten(child, prefix ? `${prefix}.${key}` : key, out);
    }
  } else {
    out[prefix] = value;
  }
  return out;
}

function placeholders(text) {
  const found = new Set();
  for (const match of String(text).matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)) found.add(match[1]);
  return [...found].sort();
}

let files;
try {
  files = readdirSync(dir).filter((name) => name.endsWith(".json")).sort();
} catch (error) {
  console.error(`check:i18n: cannot read ${dir}: ${error.message}`);
  process.exit(1);
}

const locales = files.map((file) => file.replace(/\.json$/, ""));
if (!locales.includes(BASE_LOCALE)) {
  console.error(`check:i18n: ${dir} has no ${BASE_LOCALE}.json`);
  process.exit(1);
}

function load(locale) {
  const path = join(dir, `${locale}.json`);
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("top level is not a JSON object");
    }
    return flatten(parsed);
  } catch (error) {
    console.error(`check:i18n: ${locale}.json is unusable: ${error.message}`);
    return null;
  }
}

const base = load(BASE_LOCALE);
if (!base) process.exit(1);
const baseKeys = Object.keys(base);
const baseSet = new Set(baseKeys);

let failed = false;
const report = (line) => console.log(line);

report(`check:i18n locales dir ${dir} (base ${BASE_LOCALE}: ${baseKeys.length} keys)`);

for (const locale of locales) {
  const flat = locale === BASE_LOCALE ? base : load(locale);
  if (!flat) {
    failed = true;
    continue;
  }
  const keys = Object.keys(flat);
  const keySet = new Set(keys);
  const missing = baseKeys.filter((key) => !keySet.has(key));
  const extra = keys.filter((key) => !baseSet.has(key));
  const empty = keys.filter((key) => {
    const value = flat[key];
    return typeof value !== "string" || value.trim() === "";
  });
  const placeholderMismatch = keys
    .filter((key) => baseSet.has(key) && !empty.includes(key))
    .filter((key) => {
      const expected = placeholders(base[key]).join(",");
      return placeholders(flat[key]).join(",") !== expected;
    })
    .map((key) => {
      const expected = placeholders(base[key]).join(",") || "(none)";
      const actual = placeholders(flat[key]).join(",") || "(none)";
      return `${key} expected ${expected} got ${actual}`;
    });
  const ok = missing.length === 0 && extra.length === 0 && empty.length === 0 && placeholderMismatch.length === 0;
  if (!ok) failed = true;
  report(
    `${locale}: ${keys.length} keys, ${missing.length} missing, ${extra.length} extra, ${empty.length} empty, ` +
      `${placeholderMismatch.length} placeholder mismatches — ${ok ? "OK" : "FAIL"}`,
  );
  for (const key of missing) report(`  missing: ${key}`);
  for (const key of extra) report(`  extra: ${key}`);
  for (const key of empty) report(`  empty: ${key}`);
  for (const detail of placeholderMismatch) report(`  placeholder: ${detail}`);
}

if (failed) {
  console.error("check:i18n FAILED — every locale must match en exactly");
  process.exit(1);
}
report(`check:i18n OK — ${locales.length} locales (${locales.join(", ")}) share ${baseKeys.length} keys`);
