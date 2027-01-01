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
  | "too_large"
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

/**
 * Ceiling on the raw registry text: 5 MB. The import is an on-device, main-thread
 * operation, so a picked file is refused by size before `JSON.parse` ever runs
 * (Settings checks `File.size` first, this is the authority for the text).
 */
export const MAX_REGISTRY_BYTES = 5 * 1024 * 1024;

/**
 * Ceiling on rows in `entries`: 50 000. Every row runs GTIN check-digit
 * validation, so the count is bounded before `inspectRegistry` loops over it.
 */
export const MAX_REGISTRY_ROWS = 50_000;

/** How many duplicate GTINs a refusal message names before "+N more". */
const MAX_LISTED_DUPLICATES = 5;

function fail(code: RegistryImportErrorCode, message: string, detail?: string): RegistryImportFailure {
  return detail ? { ok: false, code, message, detail } : { ok: false, code, message };
}

function formatCount(n: number): string {
  return n.toLocaleString("en-US");
}

/**
 * Exact UTF-8 byte length of a string — the ceiling is on bytes read, not on
 * UTF-16 code units. Counted in place (no `TextEncoder().encode()` copy) so a
 * huge pick is measured rather than duplicated in memory; a lone surrogate
 * counts as 3 bytes, like its U+FFFD replacement, and a surrogate pair as 4.
 */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) {
      bytes += 1;
    } else if (c < 0x800) {
      bytes += 2;
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/** Detail phrase for a text over the byte ceiling: actual size and the limit. */
export function tooLargeBytesDetail(bytes: number): string {
  return `${formatCount(bytes)} bytes (limit ${formatCount(MAX_REGISTRY_BYTES)} bytes, 5 MB)`;
}

/** Detail phrase for a document over the row ceiling: actual rows and the limit. */
export function tooLargeRowsDetail(rows: number): string {
  return `${formatCount(rows)} rows (limit ${formatCount(MAX_REGISTRY_ROWS)} rows)`;
}

function tooLarge(detail: string): RegistryImportFailure {
  return fail("too_large", `That file is too large: ${detail}, so nothing was loaded.`, detail);
}

/**
 * Fast-path check for a picked file, before any of it is read into memory:
 * a `too_large` refusal when `File.size` is over the byte ceiling, else null
 * (the decoded text is re-checked by `parseRegistryFile`, which is the authority).
 */
export function registryFileTooLarge(bytes: number): RegistryImportFailure | null {
  return bytes > MAX_REGISTRY_BYTES ? tooLarge(tooLargeBytesDetail(bytes)) : null;
}

/**
 * Parse and validate a registry file's text.
 *
 * Refused (and nothing to install) when: the text is over the byte ceiling, the
 * document lists more rows than the row ceiling, the text isn't JSON, the
 * document isn't a versioned registry, the version is below the minimum, the
 * file lists no products (the bundled empty seed), no row is valid, or the same
 * GTIN appears more than once. Invalid rows are skipped with a count when other
 * rows are valid.
 */
export function parseRegistryFile(text: string, now: Date = new Date()): RegistryImportOutcome {
  const input = typeof text === "string" ? text : "";
  // Size first: nothing below this line sees a document that is over the ceiling.
  const bytes = utf8ByteLength(input);
  if (bytes > MAX_REGISTRY_BYTES) return tooLarge(tooLargeBytesDetail(bytes));

  const raw = input.trim();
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
  if (record.entries.length > MAX_REGISTRY_ROWS) {
    // Bounded before inspectRegistry validates every row's GTIN check digit.
    return tooLarge(tooLargeRowsDetail(record.entries.length));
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
