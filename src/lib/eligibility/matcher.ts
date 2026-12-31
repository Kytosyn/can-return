import type {
  DepositMarkEntry,
  EligibilityDatabase,
  EligibilityResult,
} from "./types";
import { looseCanonicalGtin, normaliseBarcode } from "../barcode/gtin";

export const BCRS_MIN_ML = 150;
export const BCRS_MAX_ML = 3000;

/** BCRS started 1 April 2026; the transition period ran until 30 Sep 2026. */
export const SCHEME_START = new Date("2026-04-01T00:00:00+08:00");
/** From 1 Oct 2026 every regulated container must carry the Deposit Mark. */
export const MARK_MANDATORY_FROM = new Date("2026-10-01T00:00:00+08:00");

/**
 * Version of the bundled seed registry. Version 2 marks the switch from the
 * old sample database (6 invented barcodes, version 1) to the honest, empty
 * seed — any cached registry below this version is discarded on load.
 */
export const SEED_REGISTRY_VERSION = 2;
export const MIN_TRUSTED_REGISTRY_VERSION = 2;

/**
 * BCRS covers any plastic or metal container (Resource Sustainability
 * (Beverage Container Return Scheme) Regulations 2026, reg 3): PET, PP, HDPE,
 * LDPE and other plastics, plus aluminium and steel. Glass, beverage cartons,
 * pouches and unclassified "other" packaging are excluded.
 */
const COVERED_MATERIALS = new Set([
  "pet",
  "pp",
  "hdpe",
  "ldpe",
  "other_plastic",
  "aluminium",
  "steel",
]);

export function isCoveredMaterial(material: string): boolean {
  return COVERED_MATERIALS.has(material);
}

export function isCoveredSize(volumeMl: number): boolean {
  return Number.isFinite(volumeMl) && volumeMl >= BCRS_MIN_ML && volumeMl <= BCRS_MAX_ML;
}

/** Find the registry entry for a normalised barcode (any GTIN form matches). */
export function findRegistryEntry(
  db: EligibilityDatabase,
  gtin14: string,
): DepositMarkEntry | undefined {
  for (const entry of db.entries) {
    if (looseCanonicalGtin(entry.barcode) === gtin14) return entry;
  }
  return undefined;
}

/**
 * Check a barcode against the local product registry.
 *
 * Honesty rules (settled with CoS, 31 Dec 2026):
 *   - Not in the registry ⇒ `uncertain` + "check the Deposit Mark". NEVER `not_eligible`.
 *     No public bulk registry of BCRS products exists, and from 1 Oct 2026 the
 *     mark + material + size is the eligibility signal.
 *   - No registry installed on this device ⇒ `uncertain` (no_registry).
 *   - `not_eligible` only for confirmed exclusions: material not covered
 *     (glass/carton/pouch/other — all plastics and metals are covered) or
 *     volume outside 150 ml–3 L.
 *   - Registered but no mark on record ⇒ `uncertain` (with transition-aware copy).
 *   - `eligible` only when a registry entry confirms material, size and the mark.
 *
 * `now` is injectable so the transition-period branch stays testable.
 */
export function checkEligibility(
  barcode: string,
  db: EligibilityDatabase,
  now: Date = new Date(),
): EligibilityResult {
  const norm = normaliseBarcode(barcode);
  const registryCount = db.entries.length;
  const registryLoaded = registryCount > 0;

  if (!norm.ok || !norm.gtin14) {
    return {
      verdict: "uncertain",
      code: "invalid_barcode",
      reason: `That doesn't look like a valid product barcode — ${norm.error ?? "check the digits."} Check the number printed under the barcode and try again.`,
      registryLoaded,
      registryCount,
    };
  }

  const entry = findRegistryEntry(db, norm.gtin14);

  if (!entry) {
    if (!registryLoaded) {
      return {
        verdict: "uncertain",
        code: "no_registry",
        gtin14: norm.gtin14,
        registryLoaded,
        registryCount,
        reason:
          "No product registry is installed on this device, so this barcode can't be confirmed. Look for the circular 10¢ \"SG Return\" Deposit Mark on the container: if it carries the mark, the deposit was paid and the container is returnable.",
      };
    }
    return {
      verdict: "uncertain",
      code: "not_in_registry",
      gtin14: norm.gtin14,
      registryLoaded,
      registryCount,
      reason: `This barcode is not in the local product registry (${db.entries.length} products), so it can't be confirmed. It may still carry a 10¢ deposit — check the container for the SG Return Deposit Mark.`,
    };
  }

  if (!isCoveredMaterial(entry.material)) {
    return {
      verdict: "not_eligible",
      code: "excluded_material",
      gtin14: norm.gtin14,
      entry,
      registryLoaded,
      registryCount,
      reason: `Container material (${entry.material}) is not covered by BCRS. BCRS covers plastic (PET, PP, HDPE and other plastics) and metal (aluminium, steel) containers; glass, cartons and pouches are excluded.`,
    };
  }

  if (!isCoveredSize(entry.volumeMl)) {
    return {
      verdict: "not_eligible",
      code: "excluded_size",
      gtin14: norm.gtin14,
      entry,
      registryLoaded,
      registryCount,
      reason: `Container size (${entry.volumeMl} ml) is outside the 150 ml–3 L BCRS range.`,
    };
  }

  if (!entry.hasDepositMark) {
    const name = entry.productName ?? "This product";
    if (now < MARK_MANDATORY_FROM) {
      return {
        verdict: "uncertain",
        code: "registered_no_mark_transition",
        gtin14: norm.gtin14,
        entry,
        registryLoaded,
        registryCount,
        reason: `${name} is registered but has no Deposit Mark on record yet. During the transition period (1 Apr – 30 Sep 2026) it should still be returnable — check the container for the mark.`,
      };
    }
    return {
      verdict: "uncertain",
      code: "registered_no_mark",
      gtin14: norm.gtin14,
      entry,
      registryLoaded,
      registryCount,
      reason: `${name} is registered but has no Deposit Mark on record. Since 1 Oct 2026 every regulated container must carry the SG Return mark — check the container; if the mark is missing, ask the retailer.`,
    };
  }

  return {
    verdict: "eligible",
    code: "eligible",
    gtin14: norm.gtin14,
    entry,
    registryLoaded,
    registryCount,
    reason: `${entry.productName ?? "This container"} is in the BCRS registry and carries a 10¢ deposit. Return it to any Return Right reverse vending machine.`,
  };
}

/**
 * Bundled seed registry. Deliberately empty: we hold no BCRS registry data and
 * never invent barcodes, so every lookup stays `uncertain` and points the user
 * at the Deposit Mark until a real registry is dropped in at
 * `public/bcrs-products.json`.
 */
export function getSeedDatabase(): EligibilityDatabase {
  return {
    version: SEED_REGISTRY_VERSION,
    lastSynced: null,
    source: "seed — no registry installed",
    notes:
      "Replace public/bcrs-products.json with a real BCRS registered-product registry (version, source, entries[]) to enable barcode confirmation. No invented barcodes are shipped.",
    entries: [],
  };
}

/** @deprecated Use getSeedDatabase(); kept as an alias so older imports keep working. */
export const getSampleDatabase = getSeedDatabase;
