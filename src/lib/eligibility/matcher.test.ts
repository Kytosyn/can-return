import { describe, expect, it } from "vitest";
import {
  BCRS_MAX_ML,
  BCRS_MIN_ML,
  checkEligibility,
  getSeedDatabase,
  isCoveredMaterial,
  isCoveredSize,
} from "./matcher";
import type { DepositMarkEntry, EligibilityDatabase, Material } from "./types";

const NOW = new Date("2027-01-01T00:00:00+08:00");

/** Build a valid EAN-13 from a 12-digit base (prefix 957501 = Singapore GS1). */
function ean13(base12: string): string {
  const sum = base12
    .split("")
    .map(Number)
    .reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 1 : 3), 0);
  return base12 + String((10 - (sum % 10)) % 10);
}

let seq = 0;
function entry(
  material: Material,
  volumeMl: number,
  overrides: Partial<DepositMarkEntry> = {},
): DepositMarkEntry {
  seq += 1;
  return {
    barcode: ean13(`957501${String(234500 + seq).padStart(6, "0")}`),
    material,
    volumeMl,
    hasDepositMark: true,
    productName: `${material} container`,
    ...overrides,
  };
}

function db(entries: DepositMarkEntry[]): EligibilityDatabase {
  return { version: 2, lastSynced: null, source: "test", entries };
}

describe("BCRS material scope", () => {
  // NEA: all plastic (PET, PP, HDPE, etc.) and metal (aluminium, steel).
  const covered: Material[] = [
    "pet",
    "pp",
    "hdpe",
    "ldpe",
    "other_plastic",
    "aluminium",
    "steel",
  ];
  // NEA: glass, beverage cartons and pouches are excluded.
  const excluded: Material[] = ["glass", "carton", "pouch", "other"];

  it.each(covered)("isCoveredMaterial(%s) is true", (material) => {
    expect(isCoveredMaterial(material)).toBe(true);
  });

  it.each(excluded)("isCoveredMaterial(%s) is false", (material) => {
    expect(isCoveredMaterial(material)).toBe(false);
  });

  it("isCoveredMaterial rejects unknown strings", () => {
    expect(isCoveredMaterial("wood")).toBe(false);
    expect(isCoveredMaterial("")).toBe(false);
  });

  it("size bounds are inclusive at 150 ml and 3000 ml", () => {
    expect(isCoveredSize(BCRS_MIN_ML)).toBe(true);
    expect(isCoveredSize(BCRS_MAX_ML)).toBe(true);
    expect(isCoveredSize(BCRS_MIN_ML - 1)).toBe(false);
    expect(isCoveredSize(BCRS_MAX_ML + 1)).toBe(false);
    expect(isCoveredSize(Number.NaN)).toBe(false);
  });
});

describe("checkEligibility verdicts", () => {
  const cases: Array<{
    label: string;
    material: Material;
    volumeMl: number;
    verdict: "eligible" | "not_eligible";
    code: string;
  }> = [
    { label: "PP 500 ml with mark", material: "pp", volumeMl: 500, verdict: "eligible", code: "eligible" },
    { label: "HDPE 1000 ml with mark", material: "hdpe", volumeMl: 1000, verdict: "eligible", code: "eligible" },
    { label: "LDPE 250 ml with mark", material: "ldpe", volumeMl: 250, verdict: "eligible", code: "eligible" },
    { label: "other_plastic 750 ml with mark", material: "other_plastic", volumeMl: 750, verdict: "eligible", code: "eligible" },
    { label: "aluminium 330 ml with mark", material: "aluminium", volumeMl: 330, verdict: "eligible", code: "eligible" },
    { label: "steel 500 ml with mark", material: "steel", volumeMl: 500, verdict: "eligible", code: "eligible" },
    { label: "PET 330 ml with mark", material: "pet", volumeMl: 330, verdict: "eligible", code: "eligible" },
    { label: "glass 500 ml with mark", material: "glass", volumeMl: 500, verdict: "not_eligible", code: "excluded_material" },
    { label: "carton 500 ml with mark", material: "carton", volumeMl: 500, verdict: "not_eligible", code: "excluded_material" },
    { label: "pouch 500 ml with mark", material: "pouch", volumeMl: 500, verdict: "not_eligible", code: "excluded_material" },
    { label: "PET 3.5 L with mark", material: "pet", volumeMl: 3500, verdict: "not_eligible", code: "excluded_size" },
  ];

  it.each(cases)("$label → $verdict/$code", ({ material, volumeMl, verdict, code }) => {
    const e = entry(material, volumeMl);
    const result = checkEligibility(e.barcode, db([e]), NOW);
    expect(result.verdict).toBe(verdict);
    expect(result.code).toBe(code);
  });

  it("excluded_material reason describes plastic and metal scope, not 'Only PET'", () => {
    const e = entry("glass", 500);
    const result = checkEligibility(e.barcode, db([e]), NOW);
    expect(result.verdict).toBe("not_eligible");
    expect(result.code).toBe("excluded_material");
    expect(result.reason).not.toMatch(/only pet/i);
    expect(result.reason).toMatch(/plastic/i);
    expect(result.reason).toMatch(/metal/i);
    expect(result.reason).toMatch(/glass, cartons and pouches/i);
  });

  it("registered container without a mark stays uncertain", () => {
    const e = entry("pp", 500, { hasDepositMark: false });
    const result = checkEligibility(e.barcode, db([e]), NOW);
    expect(result.verdict).toBe("uncertain");
    expect(result.code).toBe("registered_no_mark");
  });

  it("unknown barcode stays uncertain", () => {
    const e = entry("pet", 500);
    const result = checkEligibility(ean13("957501999999"), db([e]), NOW);
    expect(result.verdict).toBe("uncertain");
    expect(result.code).toBe("not_in_registry");
  });

  it("an empty registry returns uncertain/no_registry and never not_eligible", () => {
    const result = checkEligibility(ean13("957501000001"), db([]), NOW);
    expect(result.verdict).toBe("uncertain");
    expect(result.code).toBe("no_registry");
    expect(result.registryLoaded).toBe(false);
    expect(result.reason).toMatch(/Deposit Mark/i);
  });

  it("the bundled empty seed behaves like no registry installed", () => {
    const seed = getSeedDatabase();
    expect(seed.entries).toEqual([]);
    expect(seed.lastSynced).toBeNull();
    const result = checkEligibility(ean13("957501000002"), seed, NOW);
    expect(result.verdict).toBe("uncertain");
    expect(result.code).toBe("no_registry");
  });

  it("an invalid barcode returns uncertain/invalid_barcode", () => {
    const e = entry("pet", 500);
    for (const raw of ["not-a-barcode", "9575012345670", "12345", ""]) {
      const result = checkEligibility(raw, db([e]), NOW);
      expect(result.verdict, raw).toBe("uncertain");
      expect(result.code, raw).toBe("invalid_barcode");
      expect(result.entry).toBeUndefined();
    }
  });

  it("registered with the mark returns eligible", () => {
    const e = entry("pet", 500, { productName: "Test Water 500" });
    const result = checkEligibility(e.barcode, db([e]), NOW);
    expect(result.verdict).toBe("eligible");
    expect(result.code).toBe("eligible");
    expect(result.entry).toEqual(e);
    expect(result.registryLoaded).toBe(true);
    expect(result.reason).toMatch(/Test Water 500/);
  });

  it("registered without a mark during the transition period uses the transition copy", () => {
    const e = entry("pet", 500, { hasDepositMark: false });
    const duringTransition = new Date("2026-08-15T00:00:00+08:00");
    const result = checkEligibility(e.barcode, db([e]), duringTransition);
    expect(result.verdict).toBe("uncertain");
    expect(result.code).toBe("registered_no_mark_transition");
  });

  it("the same GTIN matches whether scanned as EAN-13, UPC-A or GTIN-14", () => {
    // Entry stored in EAN-13 form with a leading zero (= UPC-A 036000291452).
    const stored: DepositMarkEntry = {
      barcode: "0036000291452",
      material: "pet",
      volumeMl: 500,
      hasDepositMark: true,
      productName: "Form Test 500",
    };
    const database = db([stored]);
    for (const scanned of ["036000291452", "0036000291452", "00036000291452"]) {
      const result = checkEligibility(scanned, database, NOW);
      expect(result.verdict, scanned).toBe("eligible");
      expect(result.gtin14, scanned).toBe("00036000291452");
    }
  });

  it("regression t_4c69faeb: a PP or HDPE bottle with the Deposit Mark is eligible", () => {
    for (const material of ["pp", "hdpe"] as Material[]) {
      const e = entry(material, 500);
      const result = checkEligibility(e.barcode, db([e]), NOW);
      expect(result.verdict, material).toBe("eligible");
      expect(result.code, material).toBe("eligible");
      expect(result.reason, material).toMatch(/10¢ deposit/);
    }
  });

  it("records the registry entry count on every verdict (t_4ae791c9)", () => {
    const e = entry("pet", 500);
    expect(checkEligibility(e.barcode, db([e]), NOW).registryCount).toBe(1);
    expect(checkEligibility(ean13("957501999999"), db([e, entry("pp", 500)]), NOW).registryCount).toBe(2);
    expect(checkEligibility(e.barcode, db([]), NOW).registryCount).toBe(0);
    expect(checkEligibility("12345", db([e]), NOW).registryCount).toBe(1);
  });
});
