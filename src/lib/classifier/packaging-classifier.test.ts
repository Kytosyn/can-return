import { describe, expect, it } from "vitest";
import {
  CONFIDENT_MATCH_PROBABILITY,
  mapPredictions,
} from "./packaging-classifier";

describe("mapPredictions — ImageNet label to container guess", () => {
  it("accepts a mapped class when it is the top-1 label at 0.2", () => {
    const result = mapPredictions([
      { className: "water bottle", probability: 0.2 },
      { className: "sports car, sport car", probability: 0.1 },
    ]);
    expect(result.matched).toBe(true);
    expect(result.category).toBe("bottle/plastic");
    expect(result.label).toBe("Plastic Bottle (PET)");
    expect(result.materialHint).toBe("pet");
    expect(result.confidence).toBe(0.2);
    expect(result.reason).toContain("water bottle");
    expect(result.predictions[0]).toMatchObject({
      category: "bottle/plastic",
      imagenetClass: "water bottle",
      confidence: 0.2,
    });
    expect(result.rawTop).toHaveLength(2);
  });

  it("accepts a top-1 mapped class at exactly the 0.15 bar", () => {
    const result = mapPredictions([{ className: "milk can", probability: 0.15 }]);
    expect(result.matched).toBe(true);
    expect(result.category).toBe("can/steel");
    expect(result.materialHint).toBe("steel");
    expect(result.label).toBe("Steel Can");
  });

  it("rejects a mapped class that is only rank 3, even at 0.4", () => {
    const result = mapPredictions([
      { className: "sports car, sport car", probability: 0.5 },
      { className: "car wheel", probability: 0.4 },
      { className: "water bottle", probability: 0.4 },
    ]);
    expect(result.matched).toBe(false);
    expect(result.category).toBeNull();
    expect(result.label).toBeNull();
    expect(result.confidence).toBe(0);
    expect(result.materialHint).toBeNull();
    expect(result.reason).toContain("sports car, sport car");
    expect(result.reason).toMatch(/not a container this build can classify/);
    // Transparency: mapped labels and raw top-K are still reported.
    expect(result.rawTop).toHaveLength(3);
    expect(result.predictions).toHaveLength(1);
    expect(result.predictions[0]).toMatchObject({
      category: "bottle/plastic",
      confidence: 0.4,
    });
  });

  it("rejects a top-1 mapped class at 0.05 (below the bar)", () => {
    const result = mapPredictions([
      { className: "beer bottle", probability: 0.05 },
      { className: "jar", probability: 0.03 },
    ]);
    expect(result.matched).toBe(false);
    expect(result.category).toBeNull();
    expect(result.label).toBeNull();
    expect(result.confidence).toBe(0);
    expect(result.materialHint).toBeNull();
    expect(result.reason).toContain("beer bottle");
    expect(result.reason).toMatch(/not a container this build can confidently classify/);
    expect(result.predictions).toHaveLength(1);
    expect(result.predictions[0]).toMatchObject({
      category: "bottle/glass",
      confidence: 0.05,
    });
  });

  it("rejects an empty prediction array", () => {
    const result = mapPredictions([]);
    expect(result.matched).toBe(false);
    expect(result.category).toBeNull();
    expect(result.label).toBeNull();
    expect(result.confidence).toBe(0);
    expect(result.materialHint).toBeNull();
    expect(result.predictions).toEqual([]);
    expect(result.rawTop).toEqual([]);
    expect(result.reason).toMatch(/no ImageNet labels/i);
  });

  it("does not label a can as a plastic bottle from a 6% top-10 hit", () => {
    // Top label is not a mapped container class; "water bottle" only appears
    // in the tail at 0.06. The old 0.05 top-10 rule would have returned
    // "Plastic Bottle (PET)" here.
    const result = mapPredictions([
      { className: "drinking glass", probability: 0.3 },
      { className: "water bottle", probability: 0.06 },
    ]);
    expect(result.matched).toBe(false);
    expect(result.label).toBeNull();
    expect(result.materialHint).toBeNull();
  });

  it("has no aluminium-can category — no ImageNet label reaches one", () => {
    const result = mapPredictions([
      { className: "milk can", probability: 0.6 },
    ]);
    expect(result.matched).toBe(true);
    expect(result.category).toBe("can/steel");
    // The PackagingCategory union has no "can/aluminium" member at all.
    expect(["can/steel", "bottle/plastic", "bottle/glass", "packet/tetrapak"]).toContain(
      result.category as string,
    );
    expect((result.category as string).includes("aluminium")).toBe(false);
  });

  it("uses an explicit 0.15 confidence bar", () => {
    expect(CONFIDENT_MATCH_PROBABILITY).toBe(0.15);
  });
});
