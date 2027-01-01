import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import { analyzeDepositMark, CONFIDENCE_THRESHOLD } from "./analyze";

/**
 * Regression lock for the SG Return deposit-mark detector's measured accuracy.
 *
 * The labelled fixture set lives in fixtures/deposit-mark/ (108 frames at the
 * detector's 256 px analysis input: 56 positives with the official mark
 * artwork, 52 negatives across 14 hard classes). The measurement is recorded
 * in docs/DEPOSIT-MARK-ACCURACY.md and reproduced by `npm run measure:deposit`.
 *
 * If these counts change, the detector's behaviour changed: re-run
 * `npm run measure:deposit`, update docs/DEPOSIT-MARK-ACCURACY.md, the
 * accuracy numbers in the UI copy (depositResult.* / live.deposit* in
 * src/i18n/locales/*.json) and this test together.
 */

const FIXTURES_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../fixtures/deposit-mark",
);

interface ManifestFixture {
  file: string;
  label: "positive" | "negative";
  class: string;
}

interface Manifest {
  fixtures: ManifestFixture[];
}

const manifest: Manifest = JSON.parse(
  fs.readFileSync(path.join(FIXTURES_DIR, "manifest.json"), "utf8"),
);

function analyzeFixture(fx: ManifestFixture) {
  const png = PNG.sync.read(fs.readFileSync(path.join(FIXTURES_DIR, fx.file)));
  return analyzeDepositMark({
    data: new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.length),
    width: png.width,
    height: png.height,
  });
}

describe("SG Return deposit-mark detector — labelled fixture measurement", () => {
  it("fixture set is 108 labelled frames: 56 positives, 52 negatives across 14 negative classes", () => {
    const positives = manifest.fixtures.filter((f) => f.label === "positive");
    const negatives = manifest.fixtures.filter((f) => f.label === "negative");
    expect(manifest.fixtures).toHaveLength(108);
    expect(positives).toHaveLength(56);
    expect(negatives).toHaveLength(52);
    expect(new Set(negatives.map((f) => f.class)).size).toBe(14);
    expect(new Set(positives.map((f) => f.class))).toEqual(
      new Set(["size-sweep", "rotation-sweep", "degradation", "realistic"]),
    );
  });

  it("records the documented accuracy at the shipped threshold (0.40)", () => {
    expect(CONFIDENCE_THRESHOLD).toBe(0.4);

    let tp = 0;
    let fp = 0;
    let fn = 0;
    let tn = 0;
    const falsePositives: string[] = [];
    const falseNegatives: string[] = [];

    for (const fx of manifest.fixtures) {
      const detected = analyzeFixture(fx).detected;
      if (fx.label === "positive") {
        if (detected) tp++;
        else {
          fn++;
          falseNegatives.push(fx.file);
        }
      } else if (detected) {
        fp++;
        falsePositives.push(fx.file);
      } else {
        tn++;
      }
    }

    const total = tp + fp + fn + tn;
    const precision = tp / (tp + fp);
    const recall = tp / (tp + fn);
    const accuracy = (tp + tn) / total;

    // Recorded in docs/DEPOSIT-MARK-ACCURACY.md (measured 1 Jan 2027):
    // precision 0.533, recall 1.000, accuracy 0.546, 49 of 52 negatives flagged.
    expect({
      total,
      tp,
      fp,
      fn,
      tn,
      precision: Number(precision.toFixed(3)),
      recall: Number(recall.toFixed(3)),
      accuracy: Number(accuracy.toFixed(3)),
      falsePositives: falsePositives.length,
      falseNegatives: falseNegatives.length,
    }).toEqual({
      total: 108,
      tp: 56,
      fp: 49,
      fn: 0,
      tn: 3,
      precision: 0.533,
      recall: 1,
      accuracy: 0.546,
      falsePositives: 49,
      falseNegatives: 0,
    });

    // The only negatives correctly rejected are the three flat frames.
    expect(falsePositives.filter((f) => f.includes("neg-flat-"))).toEqual([]);
    expect(manifest.fixtures.filter((f) => f.class === "flat").map((f) => f.file.split("/").pop())).toEqual([
      "neg-flat-01-white.png",
      "neg-flat-02-black.png",
      "neg-flat-03-grey.png",
    ]);
  }, 30_000);
});
