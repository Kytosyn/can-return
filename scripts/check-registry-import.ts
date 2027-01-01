/**
 * Check: a product registry the user loads from a file actually turns barcode
 * confirmation on (card t_d966e1a3, PR bot/t_0b1192c1-registry-import).
 *
 * Runs the real library code the Settings import uses — `parseRegistryFile`
 * (src/lib/eligibility/import.ts) → `checkEligibility` / `findRegistryEntry`
 * (src/lib/eligibility/matcher.ts) — against a 3-entry fixture registry, and
 * asserts that untrustworthy files are refused without touching the registry
 * already installed.
 *
 * The fixture barcodes are SYNTHETIC test-only GTIN-13s in a reserved-looking
 * 0999 block: they are never shipped, `public/bcrs-products.json` stays the
 * empty seed, and nothing here is a claim about a real beverage product.
 *
 * Run with `npm run check:registry` (scripts/check-registry-import.mjs bundles
 * this file with esbuild, because Node can't import the TypeScript sources).
 */
import { parseRegistryFile } from "../src/lib/eligibility/import";
import {
  checkEligibility,
  findRegistryEntry,
  getSeedDatabase,
} from "../src/lib/eligibility/matcher";
import { isSeedRegistry, syncEligibilityRegistry, validateRegistry } from "../src/lib/eligibility/sync";
import { normaliseBarcode } from "../src/lib/barcode/gtin";
import type { EligibilityDatabase } from "../src/lib/eligibility/types";
import { clearAllData } from "../src/lib/storage/local";
import { useAppStore } from "../src/store";

// --- tiny assertion harness -------------------------------------------------

interface Row {
  name: string;
  ok: boolean;
  detail: string;
}

const rows: Row[] = [];

function record(name: string, ok: boolean, detail = ""): void {
  rows.push({ name, ok: Boolean(ok), detail });
}

function eq(name: string, actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  record(name, a === e, a === e ? `= ${a}` : `expected ${e}, got ${a}`);
}

// --- synthetic fixture -----------------------------------------------------

const FIXTURE = {
  version: 2,
  source: "check-registry-import fixture — synthetic test data, not real products",
  lastSynced: "2027-01-01T00:00:00.000Z",
  entries: [
    {
      barcode: "0999000000014", // EAN-13 (UPC-A 999000000014, GTIN-14 00999000000014)
      material: "pet",
      volumeMl: 500,
      hasDepositMark: true,
      productName: "Fixture PET bottle 500 ml",
      producer: "Fixture (synthetic test data)",
    },
    {
      barcode: "0999000000021",
      material: "aluminium",
      volumeMl: 330,
      hasDepositMark: true,
      productName: "Fixture aluminium can 330 ml",
      producer: "Fixture (synthetic test data)",
    },
    {
      barcode: "0999000000038",
      material: "glass",
      volumeMl: 500,
      hasDepositMark: true,
      productName: "Fixture glass bottle 500 ml",
      producer: "Fixture (synthetic test data)",
    },
  ],
};

const PET_EAN13 = "0999000000014";
const PET_UPCA = "999000000014";
const PET_GTIN14 = "00999000000014";
const ALU_EAN13 = "0999000000021";
const GLASS_EAN13 = "0999000000038";

const fixtureText = JSON.stringify(FIXTURE);

// --- 0. baseline: the bundled seed answers "no registry" --------------------

const seed = getSeedDatabase();
eq("seed registry has 0 entries", seed.entries.length, 0);
eq(
  "barcode before any import → uncertain/no_registry (the dead end)",
  (() => {
    const r = checkEligibility(PET_EAN13, seed);
    return [r.verdict, r.code, r.registryLoaded];
  })(),
  ["uncertain", "no_registry", false],
);

// --- 1. import the 3-entry fixture -----------------------------------------

const imported = parseRegistryFile(fixtureText);
record("fixture parses as a usable registry", imported.ok, imported.ok ? "" : `${imported.code}: ${imported.message}`);

let db: EligibilityDatabase = seed;
if (imported.ok) {
  db = imported.db;
  eq("imported entries", db.entries.length, 3);
  eq("imported version", db.version, 2);
  eq("imported source", db.source, FIXTURE.source);
  eq("imported lastSynced", db.lastSynced, FIXTURE.lastSynced);
  eq("imported invalid rows", imported.invalidRows, 0);
  eq("imported registry is not the seed", isSeedRegistry(db), false);
} else {
  record("imported entries", false, "fixture import failed, remaining assertions skipped");
}

// validateRegistry (the network-sync validator) accepts the same document.
eq("validateRegistry agrees on the fixture", validateRegistry(FIXTURE)?.entries.length, 3);

// --- 2. one product, three printed GTIN forms ------------------------------

record(
  "normaliseBarcode accepts EAN-13, UPC-A and GTIN-14 forms of the PET GTIN",
  [PET_EAN13, PET_UPCA, PET_GTIN14].every((b) => {
    const n = normaliseBarcode(b);
    return n.ok && n.gtin14 === PET_GTIN14;
  }),
  `all three → ${PET_GTIN14}`,
);

for (const [label, code] of [
  ["EAN-13", PET_EAN13],
  ["UPC-A", PET_UPCA],
  ["GTIN-14", PET_GTIN14],
] as const) {
  const entry = findRegistryEntry(db, normaliseBarcode(code).gtin14 ?? "");
  eq(`findRegistryEntry matches the PET entry via ${label} (${code})`, entry?.productName, "Fixture PET bottle 500 ml");
}

// --- 3. verdicts the scan path returns -------------------------------------

function verdictOf(barcode: string): [string, string | undefined] {
  const r = checkEligibility(barcode, db);
  return [r.verdict, r.code];
}

eq("PET 500 ml EAN-13 → eligible", verdictOf(PET_EAN13), ["eligible", "eligible"]);
eq("PET 500 ml UPC-A → eligible", verdictOf(PET_UPCA), ["eligible", "eligible"]);
eq("PET 500 ml GTIN-14 → eligible", verdictOf(PET_GTIN14), ["eligible", "eligible"]);
eq("aluminium 330 ml → eligible", verdictOf(ALU_EAN13), ["eligible", "eligible"]);
eq("glass 500 ml → not_eligible / excluded_material", verdictOf(GLASS_EAN13), ["not_eligible", "excluded_material"]);

record("registryLoaded is true once the fixture is imported", checkEligibility(PET_EAN13, db).registryLoaded === true);
record(
  "a GTIN that is not in the imported registry stays uncertain/not_in_registry",
  (() => {
    const r = checkEligibility("0999000000045", db); // synthetic, valid check digit, not in fixture
    return r.verdict === "uncertain" && r.code === "not_in_registry";
  })(),
);

// --- 4. refusals leave the installed registry untouched --------------------

function refusal(name: string, text: string, expectedCode: string, expectedDetail?: string): void {
  const before = JSON.stringify(db);
  const outcome = parseRegistryFile(text);
  if (outcome.ok) {
    record(name, false, "was accepted, expected a refusal");
    return;
  }
  const codeOk = outcome.code === expectedCode;
  const detailOk = expectedDetail === undefined || outcome.detail === expectedDetail;
  record(
    name,
    codeOk && detailOk,
    `code=${outcome.code}${outcome.detail ? ` detail=${outcome.detail}` : ""} — ${outcome.message}`,
  );
  record(`${name}: installed registry unchanged`, JSON.stringify(db) === before, "3-entry fixture still installed");
  record(`${name}: PET scan still eligible`, checkEligibility(PET_EAN13, db).verdict === "eligible");
}

refusal(
  "version-2 seed with entries: [] is refused as 'no products'",
  JSON.stringify({ version: 2, source: "seed — no registry installed", entries: [] }),
  "no_products",
  "0",
);
refusal("invalid JSON is refused", '{"version": 2, "entries": [', "invalid_json");
refusal("empty text is refused", "   \n", "empty_file");
refusal(
  "version 1 registry is refused (version too old)",
  JSON.stringify({ version: 1, entries: FIXTURE.entries }),
  "version_too_old",
  "1",
);
refusal(
  "missing version is not a registry",
  JSON.stringify({ entries: FIXTURE.entries }),
  "not_a_registry",
);
refusal(
  "entries not a list is not a registry",
  JSON.stringify({ version: 2, entries: {} }),
  "not_a_registry",
);
refusal(
  "rows with no valid product are refused (no_valid_rows)",
  JSON.stringify({
    version: 2,
    entries: [
      { barcode: "not-a-barcode", material: "pet", volumeMl: 500, hasDepositMark: true },
      { barcode: "0999000000014", material: "unobtainium", volumeMl: 500, hasDepositMark: true },
      { barcode: "0999000000021", material: "aluminium", volumeMl: 0, hasDepositMark: true },
    ],
  }),
  "no_valid_rows",
  "3",
);

const dupText = JSON.stringify({
  version: 2,
  entries: [
    FIXTURE.entries[0],
    { ...FIXTURE.entries[0], barcode: PET_UPCA, productName: "Duplicate printed as UPC-A" },
  ],
});
const dup = parseRegistryFile(dupText);
record(
  "duplicate GTIN (EAN-13 + UPC-A of the same product) is refused",
  !dup.ok && dup.code === "duplicate_gtins" && (dup.detail ?? "").includes(PET_GTIN14),
  dup.ok ? "was accepted" : `code=${dup.code} detail=${dup.detail} — ${dup.message}`,
);
const rejectedSeedMessage = (() => {
  const r = parseRegistryFile(JSON.stringify({ version: 2, entries: [] }));
  return r.ok ? "" : r.message;
})();
record(
  "seed refusal message says the file has no products",
  /no products/i.test(rejectedSeedMessage),
  rejectedSeedMessage,
);

// A file with one junk row but valid rows still imports, and reports what it skipped.
const mixed = parseRegistryFile(
  JSON.stringify({
    version: 2,
    source: "mixed fixture",
    entries: [FIXTURE.entries[2], { barcode: "12345", material: "pet", volumeMl: 500, hasDepositMark: true }],
  }),
);
record(
  "invalid rows are skipped with a count when other rows are valid",
  mixed.ok && mixed.db.entries.length === 1 && mixed.invalidRows === 1,
  mixed.ok ? `entries=${mixed.db.entries.length} skipped=${mixed.invalidRows}` : `${mixed.code}`,
);

// --- 5. the daily sync must not wipe a registry the user loaded -------------

// Stubs provided by the launcher (scripts/check-registry-import.mjs): fetch
// answers with the bundled empty seed document, idb-keyval is an in-memory map.
const idb = (globalThis as Record<string, any>).__CHECK_IDB__ as Map<string, unknown>;
const SEED_DOC = JSON.stringify({ version: 2, source: "seed — no registry installed", lastSynced: null, entries: [] });
let fetchCalls = 0;
(globalThis as Record<string, any>).fetch = async () => {
  fetchCalls += 1;
  return new Response(SEED_DOC, { status: 200, headers: { "content-type": "application/json" } });
};
const ELIGIBILITY_DB_KEY = "bcrs:eligibility-db";
const STALE = "2020-01-01T00:00:00.000Z"; // older than the 24 h cache window

if (idb instanceof Map) {
  // A loaded registry on the device, now stale, while the network still serves
  // the empty seed: the seed must not replace it.
  idb.set(ELIGIBILITY_DB_KEY, { ...db, lastSynced: STALE });
  const stale = await syncEligibilityRegistry();
  eq("stale loaded registry survives an empty-seed sync (origin cache)", [stale.db.entries.length, stale.status.origin, stale.status.offline], [3, "cache", false]);
  eq("…and scans still confirm after that sync", checkEligibility(PET_EAN13, stale.db).verdict, "eligible");

  // No cache at all: the empty seed is served honestly and never claims a sync.
  idb.clear();
  const cold = await syncEligibilityRegistry();
  eq("cold start with empty seed stays the seed (origin seed, lastSynced null)", [cold.db.entries.length, cold.status.origin, cold.db.lastSynced], [0, "seed", null]);

  // Fresh cache: no network request at all.
  idb.set(ELIGIBILITY_DB_KEY, { ...db, lastSynced: new Date().toISOString() });
  fetchCalls = 0;
  const fresh = await syncEligibilityRegistry();
  eq("fresh cache is used without a network fetch", [fresh.status.origin, fetchCalls], ["cache", 0]);
} else {
  record("sync checks (idb-keyval stub present)", false, "launcher did not provide the in-memory idb-keyval stub");
}

// --- 6. Delete Local Data drops the imported registry from memory ----------
//
// Settings → Delete Local Data calls clearAllData() and then resetEligibility().
// Before the store reset, eligibilityDb kept the imported registry for the rest
// of the session, so the eligibility card still showed it and scans still
// answered `eligible` from data the user had just deleted.

if (idb instanceof Map) {
  idb.clear(); // fresh device: no registry cached
  const imp = await useAppStore.getState().importRegistryFile(fixtureText);
  record("store: Settings import succeeds", imp.ok, imp.ok ? `entries=${imp.db.entries.length}` : `${imp.code}: ${imp.message}`);
  eq("store: eligibilityDb holds the imported registry", useAppStore.getState().eligibilityDb.entries.length, 3);
  eq("store: import is persisted to IndexedDB", (idb.get(ELIGIBILITY_DB_KEY) as EligibilityDatabase | undefined)?.entries.length, 3);
  eq("store: registryStatus reports the import", useAppStore.getState().registryStatus?.origin, "import");
  const beforeDelete = await useAppStore.getState().scanBarcode(PET_EAN13);
  eq("store: PET scan before the delete → eligible", [beforeDelete.verdict, beforeDelete.code], ["eligible", "eligible"]);
  eq("store: lastScan holds the eligible verdict", useAppStore.getState().lastScan?.result.verdict, "eligible");
  eq("store: dbReady is true once a registry is installed", useAppStore.getState().dbReady, true);

  // A scan that is still in flight when the user deletes must not repopulate
  // lastScan with the pre-delete verdict (its history write is a microtask).
  const pendingScan = useAppStore.getState().scanBarcode(ALU_EAN13);
  await clearAllData();
  eq("clearAllData empties the persisted registry", idb.has(ELIGIBILITY_DB_KEY), false);
  useAppStore.getState().resetEligibility();
  await pendingScan;
  eq("store: in-flight pre-delete scan does not repopulate lastScan", useAppStore.getState().lastScan, null);
  eq("store: no bcrs: keys remain persisted after the delete", Array.from(idb.keys()), []);

  eq("store: eligibilityDb back to the empty seed", useAppStore.getState().eligibilityDb.entries.length, 0);
  record("store: reset registry is the seed (no registry installed)", isSeedRegistry(useAppStore.getState().eligibilityDb));
  eq("store: registryStatus cleared", useAppStore.getState().registryStatus, null);
  eq("store: dbReady false again", useAppStore.getState().dbReady, false);

  const afterDelete = checkEligibility(PET_EAN13, useAppStore.getState().eligibilityDb);
  eq("store: checkEligibility(PET) after delete → uncertain / no_registry", [afterDelete.verdict, afterDelete.code, afterDelete.registryLoaded], ["uncertain", "no_registry", false]);
  const rescan = await useAppStore.getState().scanBarcode(PET_EAN13);
  eq("store: scanBarcode(PET) after delete → uncertain / no_registry", [rescan.verdict, rescan.code], ["uncertain", "no_registry"]);
  eq("store: lastScan now shows the uncertain verdict", useAppStore.getState().lastScan?.result.code, "no_registry");
} else {
  record("store delete checks (idb-keyval stub present)", false, "launcher did not provide the in-memory idb-keyval stub");
}

// --- report -----------------------------------------------------------------

const failed = rows.filter((r) => !r.ok);
for (const r of rows) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.detail ? ` — ${r.detail}` : ""}`);
console.log(`\n${rows.length - failed.length} passed, ${failed.length} failed`);
if (failed.length) {
  console.log("FAILED CHECKS:");
  for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`);
  process.exitCode = 1;
}
