export interface DepositMarkDetection {
  /**
   * True ONLY when the mark's own lettering ("10c" and/or "SG Return") was
   * read inside a circular candidate region by the template matcher in
   * mark-text.ts. Shape, contrast and edge-density signals can never set this
   * on their own — they are diagnostics (see signals below).
   */
  detected: boolean;
  /**
   * Template-match score 0–1 for the read lettering when detected, otherwise
   * 0. Diagnostic — not a probability that the container carries a deposit,
   * and not presented as one in the UI.
   */
  confidence: number;
  /** Individual signal scores — diagnostics only, never a verdict. */
  signals: {
    /** Circular-shape candidate score */
    circularShape: number;
    /** Text-like block score (edge/transition density — NOT reading text) */
    textPattern: number;
    /** Color contrast matches (dark on light) */
    colorContrast: number;
    /** Proximity of shape and text-like signals */
    proximity: number;
  };
  /** "verified" when the mark's lettering was read, otherwise "unverified". */
  status: "verified" | "unverified";
  /** Tokens actually read inside the candidate region, e.g. ["10c", "SG", "Return"]. */
  textRead?: string[];
  /** Bounding box of the read text region, if verified */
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
