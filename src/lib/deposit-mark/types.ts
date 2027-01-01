export interface DepositMarkDetection {
  /**
   * Template match against the mark's own artwork (see analyze.ts). A visual
   * match only — NOT proof of deposit: the barcode is the authoritative
   * eligibility signal and this flag never changes an eligibility verdict.
   * Measured confusion matrices are in docs/DEPOSIT-MARK-ACCURACY.md
   * (fixtures/deposit-mark and the held-out fixtures/deposit-mark-heldout).
   */
  detected: boolean;
  /** Mean of the two match signals below, 0–1 (not a calibrated probability). */
  confidence: number;
  /** Individual match signals, 0–1 */
  signals: {
    /** Whole-mark normalised cross-correlation against the SG Return artwork */
    artworkMatch: number;
    /** Same, restricted to the inner "10c / SG / RETURN" lettering core */
    letteringMatch: number;
  };
  /** Bounding box of the matched mark region, if found */
  region?: { x: number; y: number; width: number; height: number };
  /** Human-readable explanation */
  reason: string;
}

export interface DepositMarkSpec {
  /** Standard width in mm */
  standardWidthMm: number;
  /** Standard height in mm */
  standardHeightMm: number;
  /** Minimum width in mm */
  minWidthMm: number;
  /** Minimum height in mm */
  minHeightMm: number;
  /** Clearance around mark in mm */
  clearanceMm: number;
  /** Text content of the mark */
  textContent: string;
  /** Recommended colors */
  recommendedColors: string;
}

/** BCRS Deposit Mark specifications from the official spec sheet */
export const BCRS_DEPOSIT_MARK_SPEC: DepositMarkSpec = {
  standardWidthMm: 11.0,
  standardHeightMm: 11.7,
  minWidthMm: 9.0,
  minHeightMm: 9.7,
  clearanceMm: 1.9,
  textContent: "10c SG Return",
  recommendedColors: "Black text on white background",
};
