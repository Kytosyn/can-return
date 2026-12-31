/**
 * GTIN / barcode normalisation for BCRS product registries.
 *
 * Beverage containers are normally labelled with an EAN-13 or UPC-A barcode
 * (sometimes EAN-8). Scanning libraries can return any of these, with or
 * without spacing, and a UPC-A (12 digits) is the same product number as the
 * EAN-13 with a leading zero. We normalise to a canonical 14-digit GTIN so a
 * registry entry matches regardless of which form was printed or scanned.
 */

export interface NormalisedBarcode {
  /** True when the input is a syntactically valid GTIN (length + check digit). */
  ok: boolean;
  /** Digits only, as printed (without spaces/hyphens). Empty when invalid. */
  digits: string;
  /** Canonical zero-padded 14-digit form used for matching, when ok. */
  gtin14?: string;
  /** The printed form plus equivalent GTIN forms (e.g. UPC-A ↔ EAN-13). */
  candidates: string[];
  /** Human-readable reason when ok is false. */
  error?: string;
}

const VALID_LENGTHS = new Set([8, 12, 13, 14]);

/**
 * GS1 mod-10 check digit. Weights alternate 3,1 from the digit immediately
 * left of the check digit (right to left).
 */
export function gtinCheckDigitValid(digits: string): boolean {
  if (!/^\d+$/.test(digits) || digits.length < 2) return false;
  const body = digits.slice(0, -1);
  const check = Number(digits[digits.length - 1]);
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    // position counted from the right of the body, starting at 1
    const fromRight = body.length - i;
    const weight = fromRight % 2 === 1 ? 3 : 1;
    sum += Number(body[i]) * weight;
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === check;
}

/** Compute the check digit for a GTIN body (all digits except the check digit). */
export function computeGtinCheckDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const fromRight = body.length - i;
    const weight = fromRight % 2 === 1 ? 3 : 1;
    sum += Number(body[i]) * weight;
  }
  return (10 - (sum % 10)) % 10;
}

/** Canonical 14-digit form: zero-pad to 14. */
export function canonicalGtin14(digits: string): string {
  return digits.padStart(14, "0");
}

export function normaliseBarcode(raw: string): NormalisedBarcode {
  const cleaned = String(raw ?? "").replace(/[\s\-–—_.]/g, "");
  if (cleaned.length === 0) {
    return { ok: false, digits: "", candidates: [], error: "Enter a barcode number." };
  }
  if (!/^\d+$/.test(cleaned)) {
    return { ok: false, digits: "", candidates: [], error: "A barcode contains digits only." };
  }
  if (!VALID_LENGTHS.has(cleaned.length)) {
    return {
      ok: false,
      digits: cleaned,
      candidates: [],
      error: `A product barcode has 8, 12, 13 or 14 digits (this has ${cleaned.length}).`,
    };
  }
  if (!gtinCheckDigitValid(cleaned)) {
    return {
      ok: false,
      digits: cleaned,
      candidates: [],
      error: "The check digit doesn't match — one of the digits is probably mistyped.",
    };
  }

  // Equivalent printed forms of the same GTIN.
  const set = new Set<string>([cleaned]);
  if (cleaned.length === 12) set.add(`0${cleaned}`); // UPC-A → EAN-13
  if (cleaned.length === 13 && cleaned[0] === "0") set.add(cleaned.slice(1)); // EAN-13 → UPC-A
  if (cleaned.length === 14 && cleaned.startsWith("0")) {
    const t13 = cleaned.slice(1);
    set.add(t13);
    if (t13.startsWith("0")) set.add(t13.slice(1));
  }

  return {
    ok: true,
    digits: cleaned,
    gtin14: canonicalGtin14(cleaned),
    candidates: Array.from(set),
  };
}

/** Loose canonicalisation for registry rows (never throws, never rejects). */
export function looseCanonicalGtin(raw: string): string | null {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (!digits) return null;
  return canonicalGtin14(digits);
}
