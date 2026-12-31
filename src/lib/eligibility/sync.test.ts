import { describe, expect, it } from "vitest";
import { validateRegistry } from "./sync";

function ean13(base12: string): string {
  const sum = base12
    .split("")
    .map(Number)
    .reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 1 : 3), 0);
  return base12 + String((10 - (sum % 10)) % 10);
}

let seq = 0;
function row(material: unknown, extra: Record<string, unknown> = {}) {
  seq += 1;
  return {
    barcode: ean13(`957502${String(334500 + seq).padStart(6, "0")}`),
    material,
    volumeMl: 500,
    hasDepositMark: true,
    ...extra,
  };
}

describe("validateRegistry material schema", () => {
  it("accepts every plastic and metal value, plus excluded materials", () => {
    const materials = [
      "pet",
      "pp",
      "hdpe",
      "ldpe",
      "other_plastic",
      "aluminium",
      "steel",
      "glass",
      "carton",
      "pouch",
      "other",
    ];
    const doc = {
      version: 2,
      source: "test registry",
      entries: materials.map((m) => row(m)),
    };
    const db = validateRegistry(doc, new Date("2027-01-01T00:00:00+08:00"));
    expect(db).not.toBeNull();
    expect(db!.entries.map((e) => e.material)).toEqual(materials);
  });

  it("normalises plastic material spellings to one canonical value", () => {
    const doc = {
      version: 2,
      entries: [row("PP"), row("HDPE"), row("other-plastic"), row("plastic_other"), row(" other_plastic ")],
    };
    const db = validateRegistry(doc);
    expect(db!.entries.map((e) => e.material)).toEqual([
      "pp",
      "hdpe",
      "other_plastic",
      "other_plastic",
      "other_plastic",
    ]);
  });

  it("drops unknown material strings without losing valid rows", () => {
    const doc = {
      version: 2,
      entries: [row("pp"), row("wood"), row("pet"), row(""), row(undefined), row("hdpe")],
    };
    const db = validateRegistry(doc);
    expect(db!.entries.map((e) => e.material)).toEqual(["pp", "pet", "hdpe"]);
  });
});
