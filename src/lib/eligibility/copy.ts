import { BCRS_MAX_ML, BCRS_MIN_ML } from "./matcher";
import type { EligibilityCode, EligibilityResult } from "./types";

/**
 * Stable machine-readable reason codes, in the order the matcher can return
 * them. Mirrors the EligibilityCode union in ./types.
 */
export const ELIGIBILITY_CODES: readonly EligibilityCode[] = [
  "eligible",
  "excluded_material",
  "excluded_size",
  "registered_no_mark",
  "registered_no_mark_transition",
  "not_in_registry",
  "no_registry",
  "invalid_barcode",
];

const CODE_KEYS = new Set<string>(ELIGIBILITY_CODES);

/** Key used when a result carries no recognisable code (or an empty reason). */
export const UNKNOWN_REASON_KEY = "eligibility.codes.unknown";

/**
 * i18n key for a reason code, or null when the code is missing/unknown so the
 * caller can fall back to the matcher's English `reason` string.
 */
export function reasonKey(code?: string): string | null {
  return code && CODE_KEYS.has(code) ? `eligibility.codes.${code}` : null;
}

/** i18n key for a material label, with the raw code as the fallback value. */
export function materialKey(material: string): string {
  return `eligibility.materials.${material}`;
}

/** Minimum and maximum BCRS container sizes, formatted for interpolation. */
export function volumeRange(): { min: string; max: string } {
  const min = `${BCRS_MIN_ML} ml`;
  const max = BCRS_MAX_ML % 1000 === 0 ? `${BCRS_MAX_ML / 1000} L` : `${BCRS_MAX_ML} ml`;
  return { min, max };
}

/** Interpolation parameters for a reason code, from the result itself. */
export function reasonParams(result: EligibilityResult): Record<string, string | number> {
  const params: Record<string, string | number> = {};
  const entry = result.entry;
  if (entry) {
    params.material = entry.material;
    params.volumeMl = entry.volumeMl;
    if (entry.productName) params.productName = entry.productName;
  }
  if (result.code === "excluded_size") Object.assign(params, volumeRange());
  if (result.code === "not_in_registry") params.n = result.registryCount ?? 0;
  return params;
}

export type Translate = (
  key: string,
  options?: { defaultValue?: string } & Record<string, string | number>,
) => string;

/**
 * Localised verdict body for a result.
 *
 * Known code → `eligibility.codes.<code>` with its parameters (material,
 * volumeMl, min/max, n, productName). Unknown or missing code → the matcher's
 * English `reason` (the API/test contract), or `eligibility.codes.unknown`
 * when there is no reason text at all.
 */
export function eligibilityReasonMessage(result: EligibilityResult, t: Translate): string {
  const key = reasonKey(result.code);
  if (!key) {
    const reason = result.reason?.trim();
    return reason ? reason : t(UNKNOWN_REASON_KEY, { defaultValue: "" });
  }

  const params = reasonParams(result);
  const entry = result.entry;
  if (entry) {
    params.material = t(materialKey(entry.material), { defaultValue: entry.material });
  }
  const usesProductName =
    result.code === "eligible" ||
    result.code === "registered_no_mark" ||
    result.code === "registered_no_mark_transition";
  if (usesProductName && !params.productName) {
    const container = result.code === "eligible";
    params.productName = container
      ? t("eligibility.thisContainer", { defaultValue: "This container" })
      : t("eligibility.thisProduct", { defaultValue: "This product" });
  }
  return t(key, { ...params, defaultValue: result.reason });
}
