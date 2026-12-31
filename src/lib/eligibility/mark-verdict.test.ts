import { describe, expect, it } from "vitest";
import { checkMarkVerdict, parseVolumeMl } from "./mark-verdict";
import type { Material } from "./types";

describe("checkMarkVerdict — mark confirmed + covered material/volume", () => {
  it("returns eligible with code user_confirmed_mark for PET 500 ml", () => {
    const r = checkMarkVerdict({ markConfirmed: true, material: "pet", volumeMl: 500 });
    expect(r.verdict).toBe("eligible");
    expect(r.code).toBe("user_confirmed_mark");
    expect(r.reason).toMatch(/not a product-registry record/i);
  });

  const covered: Material[] = ["pet", "pp", "hdpe", "ldpe", "other_plastic", "aluminium", "steel"];
  it.each(covered)("is eligible for covered material %s", (material) => {
    const r = checkMarkVerdict({ markConfirmed: true, material, volumeMl: 500 });
    expect(r.verdict).toBe("eligible");
    expect(r.code).toBe("user_confirmed_mark");
  });

  it("accepts the 150 ml and 3000 ml boundaries", () => {
    expect(checkMarkVerdict({ markConfirmed: true, material: "pet", volumeMl: 150 }).verdict).toBe("eligible");
    expect(checkMarkVerdict({ markConfirmed: true, material: "pet", volumeMl: 3000 }).verdict).toBe("eligible");
  });
});

describe("checkMarkVerdict — confirmed exclusions", () => {
  const excluded: Material[] = ["glass", "carton", "pouch", "other"];
  it.each(excluded)("is not_eligible for excluded material %s even with the mark confirmed", (material) => {
    const r = checkMarkVerdict({ markConfirmed: true, material, volumeMl: 500 });
    expect(r.verdict).toBe("not_eligible");
    expect(r.code).toBe("excluded_material");
  });

  it("is not_eligible for 149 ml and 3001 ml", () => {
    const small = checkMarkVerdict({ markConfirmed: true, material: "pet", volumeMl: 149 });
    expect(small.verdict).toBe("not_eligible");
    expect(small.code).toBe("excluded_size");
    const big = checkMarkVerdict({ markConfirmed: true, material: "steel", volumeMl: 3001 });
    expect(big.verdict).toBe("not_eligible");
    expect(big.code).toBe("excluded_size");
  });

  it("exclusions hold even when the mark is not confirmed", () => {
    const r = checkMarkVerdict({ markConfirmed: false, material: "glass", volumeMl: 500 });
    expect(r.verdict).toBe("not_eligible");
    expect(r.code).toBe("excluded_material");
  });
});

describe("checkMarkVerdict — uncertain cases", () => {
  it("needs the user's confirmation: covered material/volume without it stays uncertain", () => {
    const r = checkMarkVerdict({ markConfirmed: false, material: "pet", volumeMl: 500 });
    expect(r.verdict).toBe("uncertain");
    expect(r.code).toBe("mark_not_confirmed");
  });

  it("stays uncertain when mark confirmed but material is unknown", () => {
    const r = checkMarkVerdict({ markConfirmed: true, material: null, volumeMl: 500 });
    expect(r.verdict).toBe("uncertain");
    expect(r.code).toBe("user_confirmed_mark_incomplete");
  });

  it("stays uncertain when mark confirmed but volume is unknown", () => {
    const r = checkMarkVerdict({ markConfirmed: true, material: "pet", volumeMl: null });
    expect(r.verdict).toBe("uncertain");
    expect(r.code).toBe("user_confirmed_mark_incomplete");
  });

  it("treats a non-finite volume as unknown", () => {
    const r = checkMarkVerdict({ markConfirmed: true, material: "pet", volumeMl: Number.NaN });
    expect(r.verdict).toBe("uncertain");
    expect(r.code).toBe("user_confirmed_mark_incomplete");
  });

  it("is reachable without any registry (no db argument at all)", () => {
    const r = checkMarkVerdict({ markConfirmed: true, material: "aluminium", volumeMl: 330 });
    expect(r.verdict).toBe("eligible");
  });
});

describe("parseVolumeMl", () => {
  it("parses plain and comma-grouped numbers", () => {
    expect(parseVolumeMl("500")).toBe(500);
    expect(parseVolumeMl(" 1,000 ")).toBe(1000);
    expect(parseVolumeMl("330.5")).toBe(330.5);
  });

  it("returns null for blank, non-numeric and non-positive input", () => {
    expect(parseVolumeMl("")).toBeNull();
    expect(parseVolumeMl("   ")).toBeNull();
    expect(parseVolumeMl("abc")).toBeNull();
    expect(parseVolumeMl("0")).toBeNull();
    expect(parseVolumeMl("-5")).toBeNull();
  });
});
