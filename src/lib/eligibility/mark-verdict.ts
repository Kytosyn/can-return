/**
 * Deposit-mark → eligibility verdict.
 *
 * The barcode registry path (`checkEligibility`) can only confirm a container
 * when a registry entry exists. No public bulk BCRS registry exists and the
 * bundled seed is deliberately empty, so the deposit mark itself — the signal
 * that the 10¢ deposit was actually paid — is the only user-reachable route to
 * an `eligible` answer.
 *
 * This module is a pure function (no DOM, no store, no network): the UI feeds
 * it the user's explicit confirmation of the SG Return Deposit Mark plus the
 * material and volume the user set (prefilled from an image guess where one
 * exists). It is the honest provenance for the verdict: user confirmation +
 * local BCRS rules, NOT a product-registry record.
 *
 * Rules (BCRS, Resource Sustainability (Beverage Container Return Scheme)
 * Regulations 2026):
 *   - covered material: any plastic (PET, PP, HDPE, LDPE, other plastics) or
 *     any metal (aluminium, steel); glass, cartons, pouches and other are out.
 *   - covered size: 150 ml ≤ volume ≤ 3000 ml.
 *   - confirmed excluded material or volume ⇒ `not_eligible`.
 *   - user confirmed the mark + covered material + covered volume ⇒ `eligible`
 *     (`user_confirmed_mark`), phrased as user-confirmed, not registry-backed.
 *   - mark not confirmed, or material/volume still unknown ⇒ `uncertain`.
 */

import { isCoveredMaterial, isCoveredSize } from "./matcher";
import type { EligibilityResult, Material } from "./types";

export interface MarkVerdictInput {
  /**
   * True ONLY when the user explicitly confirmed the container carries the
   * circular 10¢ "SG Return" Deposit Mark. A detector hit alone is a
   * suggestion and must never set this.
   */
  markConfirmed: boolean;
  /** Container material the user chose (or prefilled from a classifier guess). null = not chosen yet. */
  material: Material | null;
  /** Container volume in millilitres; null = unknown / not entered. */
  volumeMl: number | null;
}

/**
 * Parse the volume the user typed into the result card. Blank, non-numeric or
 * non-positive input counts as "unknown" (null) rather than a size verdict.
 */
export function parseVolumeMl(raw: string): number | null {
  const trimmed = raw.trim().replace(/,/g, "");
  if (!trimmed) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}

/**
 * Derive an eligibility verdict from a user-confirmed Deposit Mark plus
 * material and volume. Pure and synchronous — safe to unit-test from node.
 */
export function checkMarkVerdict(input: MarkVerdictInput): EligibilityResult {
  const { markConfirmed, material } = input;
  const volumeMl =
    typeof input.volumeMl === "number" && Number.isFinite(input.volumeMl) && input.volumeMl > 0
      ? input.volumeMl
      : null;

  // Confirmed exclusions: these hold regardless of the mark — a glass bottle or
  // a 3.5 L bottle is outside BCRS even if a mark is printed on it.
  if (material !== null && !isCoveredMaterial(material)) {
    return {
      verdict: "not_eligible",
      code: "excluded_material",
      reason: `Container material (${material}) is not covered by BCRS. BCRS covers plastic (PET, PP, HDPE and other plastics) and metal (aluminium, steel) containers; glass, cartons and pouches are excluded.`,
    };
  }

  if (volumeMl !== null && !isCoveredSize(volumeMl)) {
    return {
      verdict: "not_eligible",
      code: "excluded_size",
      reason: `Container size (${volumeMl} ml) is outside the 150 ml–3 L BCRS range.`,
    };
  }

  if (markConfirmed && material !== null && volumeMl !== null) {
    return {
      verdict: "eligible",
      code: "user_confirmed_mark",
      reason: `You confirmed the 10¢ SG Return Deposit Mark on a BCRS-covered container (${material}, ${volumeMl} ml). The deposit was paid — return it at any Return Right reverse vending machine. This is based on your confirmation and local BCRS rules, not a product-registry record.`,
    };
  }

  if (markConfirmed) {
    return {
      verdict: "uncertain",
      code: "user_confirmed_mark_incomplete",
      reason:
        "Mark confirmed. Choose the container's material and enter its volume (150 ml–3 L) to decide eligibility — both must be covered by BCRS.",
    };
  }

  return {
    verdict: "uncertain",
    code: "mark_not_confirmed",
    reason:
      'Not confirmed yet. If the container carries the circular 10¢ "SG Return" Deposit Mark, confirm it — then material and volume decide eligibility.',
  };
}
