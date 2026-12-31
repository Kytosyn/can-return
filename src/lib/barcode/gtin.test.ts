import { describe, expect, it } from "vitest";
import {
  canonicalGtin14,
  computeGtinCheckDigit,
  gtinCheckDigitValid,
  looseCanonicalGtin,
  normaliseBarcode,
} from "./gtin";

// Real, published GS1 numbers (valid check digits).
const EAN13 = "4006381333931";
const UPCA = "036000291452";
const EAN8 = "96385074";
const SG_EAN13 = "9575012345674";
// The same UPC-A printed as EAN-13 / GTIN-14 (leading zeros).
const UPCA_AS_EAN13 = "0036000291452";
const UPCA_AS_GTIN14 = "00036000291452";

function flipCheckDigit(digits: string): string {
  const last = Number(digits[digits.length - 1]);
  return digits.slice(0, -1) + String((last + 1) % 10);
}

describe("gtinCheckDigitValid / computeGtinCheckDigit", () => {
  it("accepts valid GS1 check digits for every GTIN length", () => {
    for (const valid of [EAN8, UPCA, EAN13, SG_EAN13, UPCA_AS_EAN13, UPCA_AS_GTIN14]) {
      expect(gtinCheckDigitValid(valid), valid).toBe(true);
    }
  });

  it("computes the check digit for a body", () => {
    expect(computeGtinCheckDigit(EAN13.slice(0, -1))).toBe(1);
    expect(computeGtinCheckDigit(UPCA.slice(0, -1))).toBe(2);
    expect(computeGtinCheckDigit(EAN8.slice(0, -1))).toBe(4);
    expect(computeGtinCheckDigit(SG_EAN13.slice(0, -1))).toBe(4);
  });

  it("rejects a wrong check digit (one mistyped digit)", () => {
    for (const valid of [EAN8, UPCA, EAN13, SG_EAN13]) {
      const bad = flipCheckDigit(valid);
      expect(gtinCheckDigitValid(bad), bad).toBe(false);
      // The body still computes the original check digit, which differs from the mistyped one.
      expect(computeGtinCheckDigit(bad.slice(0, -1))).toBe(Number(valid[valid.length - 1]));
      expect(computeGtinCheckDigit(bad.slice(0, -1))).not.toBe(Number(bad[bad.length - 1]));
    }
  });

  it("rejects non-numeric, empty and single-digit input", () => {
    expect(gtinCheckDigitValid("")).toBe(false);
    expect(gtinCheckDigitValid("1")).toBe(false);
    expect(gtinCheckDigitValid("95750123456a4")).toBe(false);
    expect(gtinCheckDigitValid(" 9575012345674")).toBe(false);
  });
});

describe("normaliseBarcode — valid inputs", () => {
  it("accepts an EAN-13", () => {
    const n = normaliseBarcode(EAN13);
    expect(n.ok).toBe(true);
    expect(n.digits).toBe(EAN13);
    expect(n.gtin14).toBe("0" + EAN13);
    expect(n.error).toBeUndefined();
  });

  it("strips spaces, hyphens and common separators before validating", () => {
    expect(normaliseBarcode("4 006381 333931").ok).toBe(true);
    expect(normaliseBarcode("4 006381 333931").digits).toBe(EAN13);
    expect(normaliseBarcode("957-5012-345674").ok).toBe(true);
    expect(normaliseBarcode("957·5012345674").ok).toBe(false); // only separators listed in the module are stripped
    expect(normaliseBarcode("957.5012345674").digits).toBe(SG_EAN13);
    expect(normaliseBarcode("957_5012345674").digits).toBe(SG_EAN13);
  });

  it("accepts EAN-8, UPC-A and GTIN-14", () => {
    expect(normaliseBarcode(EAN8).ok).toBe(true);
    expect(normaliseBarcode(UPCA).ok).toBe(true);
    expect(normaliseBarcode(UPCA_AS_GTIN14).ok).toBe(true);
  });
});

describe("normaliseBarcode — invalid inputs", () => {
  it("rejects a bad check digit and clears candidates", () => {
    const bad = flipCheckDigit(SG_EAN13);
    const n = normaliseBarcode(bad);
    expect(n.ok).toBe(false);
    expect(n.digits).toBe(bad);
    expect(n.gtin14).toBeUndefined();
    expect(n.candidates).toEqual([]);
    expect(n.error).toMatch(/check digit/i);
  });

  it("rejects a length that is not 8, 12, 13 or 14", () => {
    const n = normaliseBarcode("95750123456"); // 11 digits
    expect(n.ok).toBe(false);
    expect(n.candidates).toEqual([]);
    expect(n.error).toMatch(/8, 12, 13 or 14/);
  });

  it("rejects letters inside the barcode", () => {
    const n = normaliseBarcode("95750123456A4");
    expect(n.ok).toBe(false);
    expect(n.digits).toBe("");
    expect(n.candidates).toEqual([]);
    expect(n.error).toMatch(/digits only/i);
  });

  it("rejects empty / whitespace input", () => {
    for (const raw of ["", "   ", "---"]) {
      const n = normaliseBarcode(raw);
      expect(n.ok).toBe(false);
      expect(n.digits).toBe("");
      expect(n.candidates).toEqual([]);
      expect(n.error).toMatch(/Enter a barcode/);
    }
  });
});

describe("normaliseBarcode — equivalent printed forms (candidates)", () => {
  it("UPC-A → EAN-13 (leading zero) and a shared GTIN-14", () => {
    const n = normaliseBarcode(UPCA);
    expect(n.ok).toBe(true);
    expect(n.candidates).toEqual([UPCA, UPCA_AS_EAN13]);
    expect(n.candidates).toContain(UPCA_AS_EAN13);
    expect(n.gtin14).toBe(UPCA_AS_GTIN14);
  });

  it("EAN-13 with a leading zero → UPC-A", () => {
    const n = normaliseBarcode(UPCA_AS_EAN13);
    expect(n.ok).toBe(true);
    expect(n.candidates).toEqual([UPCA_AS_EAN13, UPCA]);
    expect(n.gtin14).toBe(UPCA_AS_GTIN14);
  });

  it("GTIN-14 with two leading zeros → EAN-13 and UPC-A", () => {
    const n = normaliseBarcode(UPCA_AS_GTIN14);
    expect(n.ok).toBe(true);
    expect(n.candidates).toEqual([UPCA_AS_GTIN14, UPCA_AS_EAN13, UPCA]);
    expect(n.gtin14).toBe(UPCA_AS_GTIN14);
  });

  it("a non-zero-prefixed EAN-13 has a single candidate but is still zero-padded to GTIN-14", () => {
    const n = normaliseBarcode(EAN13);
    expect(n.candidates).toEqual([EAN13]);
    expect(n.gtin14).toBe("0" + EAN13);
  });

  it("all printed forms of one product collapse to the same GTIN-14", () => {
    const g14s = [UPCA, UPCA_AS_EAN13, UPCA_AS_GTIN14].map((b) => normaliseBarcode(b).gtin14);
    expect(new Set(g14s)).toEqual(new Set([UPCA_AS_GTIN14]));
  });
});

describe("canonicalGtin14 / looseCanonicalGtin", () => {
  it("zero-pads to 14 digits", () => {
    expect(canonicalGtin14(EAN8)).toBe("00000096385074");
    expect(canonicalGtin14(EAN13)).toBe("0" + EAN13);
    expect(canonicalGtin14(UPCA_AS_GTIN14)).toBe(UPCA_AS_GTIN14);
  });

  it("looseCanonicalGtin strips non-digits and pads without validating", () => {
    expect(looseCanonicalGtin("0-36000-29145-2")).toBe(UPCA_AS_GTIN14);
    expect(looseCanonicalGtin("957 5012 345674")).toBe("09575012345674");
    expect(looseCanonicalGtin("")).toBeNull();
    expect(looseCanonicalGtin("no digits here")).toBeNull();
  });
});
