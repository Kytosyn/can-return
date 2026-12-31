/**
 * User-loaded product registry (Settings → Load product registry).
 *
 * No bulk public BCRS registry exists, so the bundled `/bcrs-products.json` is
 * an empty seed and barcode confirmation can't answer. This module lets the
 * user load a registry file from their device: it parses the JSON, applies the
 * same rules as the network sync (`inspectRegistry` / `validateRegistry` in
 * `sync.ts`) and refuses anything it can't trust, leaving the registry already
 * on the device untouched.
 *
 * Pure (no storage, no network) so the same function backs the UI and
 * `scripts/check-registry-import.mjs`.
 */
import type { EligibilityDatabase } from "./types";
import { MIN_TRUSTED_REGISTRY_VERSION } from "./matcher";
import { inspectRegistry } from "./sync";

export type RegistryImportErrorCode =
  | "empty_file"
  | "invalid_json"
  | "not_a_registry"
  | "version_too_old"
  | "no_products"
  | "no_valid_rows"
  | "duplicate_gtins"
  | "unreadable"
  | "persist_failed";

export interface RegistryImportFailure {
  ok: false;
  code: RegistryImportErrorCode;
  /** English explanation (also the fallback when a locale has no translation). */
  message: string;
  /** Short value interpolated into the localised message (version, GTIN list…). */
  detail?: string;
}

export interface RegistryImportSuccess {
  ok: true;
  db: EligibilityDatabase;
  /** Rows present in the file's `entries` array. */
  totalRows: number;
  /** Rows skipped because barcode, material, volume or deposit-mark were invalid. */
  invalidRows: number;
}

export type RegistryImportOutcome = RegistryImportSuccess | RegistryImportFailure;

/** How many duplicate GTINs a refusal message names before "+N more". */
const MAX_LISTED_DUPLICATES = 5;

function fail(code: RegistryImportErrorCode, message: string, detail?: string): RegistryImportFailure {
  return detail ? { ok: false, code, message, detail } : { ok: false, code, message };
}

/**
 * Parse and validate a registry file's text.
 *
 * Refused (and nothing to install) when: the text isn't JSON, the document isn't
 * a versioned registry, the version is below the minimum, the file lists no
 * products (the bundled empty seed), no row is valid, or the same GTIN appears
 * more than once. Invalid rows are skipped with a count when other rows are valid.
 */
export function parseRegistryFile(text: string, now: Date = new Date()): RegistryImportOutcome {
  const raw = typeof text === "string" ? text.trim() : "";
  if (!raw) return fail("empty_file", "That file is empty, so nothing was loaded.");

  let doc: unknown;
  try {
    doc = JSON.parse(raw);
  } catch (err) {
    const detail = err instanceof Error ? err.message : undefined;
    return fail("invalid_json", "That file is not valid JSON, so nothing was loaded.", detail);
  }

  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    return fail("not_a_registry", "That file isn't a product registry document, so nothing was loaded.");
  }
  const record = doc as Record<string, unknown>;
  const version = Number(record.version);
  if (!Number.isInteger(version)) {
    return fail(
      "not_a_registry",
      "That file isn't a product registry: it needs a whole-number `version` and an `entries` list, so nothing was loaded.",
    );
  }
  if (version < MIN_TRUSTED_REGISTRY_VERSION) {
    return fail(
      "version_too_old",
      `That registry is version ${version}; version ${MIN_TRUSTED_REGISTRY_VERSION} or higher is required, so nothing was loaded.`,
      String(version),
    );
  }
  if (!Array.isArray(record.entries)) {
    return fail(
      "not_a_registry",
      "That file isn't a product registry: it needs a whole-number `version` and an `entries` list, so nothing was loaded.",
    );
  }
  if (record.entries.length === 0) {
    return fail(
      "no_products",
      "This file has no products — it is the empty seed registry — so the registry on this device was left untouched.",
      "0",
    );
  }

  const inspection = inspectRegistry(record, now);
  if (!inspection.db) {
    return fail("not_a_registry", "That file isn't a usable product registry, so nothing was loaded.");
  }
  if (inspection.db.entries.length === 0) {
    return fail(
      "no_valid_rows",
      `None of the ${inspection.totalRows} rows in this file is a valid product (GTIN, material, volume and deposit-mark flag are all required), so nothing was loaded.`,
      String(inspection.totalRows),
    );
  }
  if (inspection.duplicateGtins.length > 0) {
    // A registry of record must not list the same GTIN twice: the reader couldn't
    // tell which row is right, so refuse rather than silently keep the first.
    const unique = Array.from(new Set(inspection.duplicateGtins));
    const listed = unique.slice(0, MAX_LISTED_DUPLICATES).join(", ");
    const more = unique.length > MAX_LISTED_DUPLICATES ? ` +${unique.length - MAX_LISTED_DUPLICATES} more` : "";
    return fail(
      "duplicate_gtins",
      `This file lists the same GTIN more than once (${listed}${more}), so nothing was loaded. Remove the duplicates and try again.`,
      `${listed}${more}`,
    );
  }

  return {
    ok: true,
    db: inspection.db,
    totalRows: inspection.totalRows,
    invalidRows: inspection.invalidRows,
  };
}
