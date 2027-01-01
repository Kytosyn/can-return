import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import { analyzeDepositMark, CONFIDENCE_THRESHOLD } from "./analyze";
import {
  MARK_TEMPLATE_ALPHA_BASE64,
  MARK_TEMPLATE_HEIGHT,
  MARK_TEMPLATE_SOURCE_SHA256,
  MARK_TEMPLATE_WIDTH,
} from "./mark-template";

/**
 * CI accuracy gate for the SG Return deposit-mark detector
 * (src/lib/deposit-mark/analyze.ts).
 *
 * Two labelled sets are measured on every `npm test` run:
 *   fixtures/deposit-mark           — calibration set (56 with the mark, 52 without)
 *   fixtures/deposit-mark-heldout   — separate held-out set (30 with, 30 without)
 *
 * The gate fails (this test fails, so CI fails) if either set misses:
 *   precision >= 0.90, recall >= 0.80, false-positive rate <= 0.10.
 *
 * Same gate from the CLI: `npm run check:deposit`
 * (scripts/measure-deposit-mark.mjs --check). Confusion matrices, sweep and
 * per-class tables are in docs/DEPOSIT-MARK-ACCURACY.md.
 *
 * History: the previous test locked in the old shape/contrast heuristic's poor
 * numbers (precision 0.533, recall 1.000, 49 of 52 negatives flagged). That
 * heuristic was replaced by the artwork template match this suite measures.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../../..");

const GATE = { minPrecision: 0.9, minRecall: 0.8, maxFalsePositiveRate: 0.1 };

interface ManifestFixture {
  file: string;
  label: "positive" | "negative";
  class: string;
}

interface Manifest {
  generatedBy?: string;
  fixtures: ManifestFixture[];
}

interface SetSpec {
  name: string;
  dir: string;
  total: number;
  positives: number;
  negatives: number;
  negativeClasses: number;
}

const SETS: SetSpec[] = [
  {
    name: "fixtures/deposit-mark (calibration)",
    dir: path.join(REPO, "fixtures", "deposit-mark"),
    total: 108,
    positives: 56,
    negatives: 52,
    negativeClasses: 14,
  },
  {
    name: "fixtures/deposit-mark-heldout (held-out)",
    dir: path.join(REPO, "fixtures", "deposit-mark-heldout"),
    total: 60,
    positives: 30,
    negatives: 30,
    negativeClasses: 4,
  },
];

function loadSet(dir: string): ManifestFixture[] {
  const manifest: Manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  return manifest.fixtures;
}

function analyzeFixture(dir: string, fx: ManifestFixture) {
  const png = PNG.sync.read(fs.readFileSync(path.join(dir, fx.file)));
  return analyzeDepositMark(
    {
      data: new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.length),
      width: png.width,
      height: png.height,
    },
    undefined,
    // The accuracy gate must not depend on host speed: disable the app's
    // wall-clock early stop (the app keeps ANALYSIS_BUDGET_MS = 220 ms).
    { budgetMs: Infinity },
  );
}

interface Confusion {
  total: number;
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  precision: number;
  recall: number;
  falsePositiveRate: number;
  falsePositives: string[];
  falseNegatives: string[];
}

function measure(dir: string, fixtures: ManifestFixture[]): Confusion {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  const falsePositives: string[] = [];
  const falseNegatives: string[] = [];
  for (const fx of fixtures) {
    const detected = analyzeFixture(dir, fx).detected;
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
  return {
    total: tp + fp + fn + tn,
    tp,
    fp,
    fn,
    tn,
    // precision is 0 when nothing was predicted positive (a gate failure anyway)
    precision: tp + fp > 0 ? tp / (tp + fp) : 0,
    recall: tp + fn > 0 ? tp / (tp + fn) : 0,
    falsePositiveRate: fp + tn > 0 ? fp / (fp + tn) : 0,
    falsePositives,
    falseNegatives,
  };
}

describe("SG Return deposit-mark detector — accuracy gate", () => {
  it("fixture sets have the documented composition", () => {
    for (const spec of SETS) {
      const fixtures = loadSet(spec.dir);
      const positives = fixtures.filter((f) => f.label === "positive");
      const negatives = fixtures.filter((f) => f.label === "negative");
      expect(fixtures.length, spec.name).toBe(spec.total);
      expect(positives.length, spec.name).toBe(spec.positives);
      expect(negatives.length, spec.name).toBe(spec.negatives);
      expect(new Set(negatives.map((f) => f.class)).size, spec.name).toBe(spec.negativeClasses);
    }
  });

  it(`shipped threshold is ${CONFIDENCE_THRESHOLD} (calibrated on fixtures/deposit-mark only)`, () => {
    // Threshold chosen from the calibration set's sweep (perfect from 0.55 up:
    // negatives top out at 0.49, positives start above 0.87). The held-out set
    // is measured with the same value — it is not tuned to it.
    expect(CONFIDENCE_THRESHOLD).toBe(0.6);
  });

  it("meets the accuracy gate on both sets: precision >= 0.90, recall >= 0.80, FPR <= 0.10", () => {
    for (const spec of SETS) {
      const c = measure(spec.dir, loadSet(spec.dir));

      // Printed so CI logs carry the measured confusion matrix.
      console.log(
        `${spec.name}: TP=${c.tp} FP=${c.fp} FN=${c.fn} TN=${c.tn} (n=${c.total}) ` +
          `precision=${c.precision.toFixed(3)} recall=${c.recall.toFixed(3)} ` +
          `FPR=${c.falsePositiveRate.toFixed(3)}`,
      );
      if (c.falsePositives.length) console.log(`  false positives: ${c.falsePositives.join(", ")}`);
      if (c.falseNegatives.length) console.log(`  false negatives: ${c.falseNegatives.join(", ")}`);

      expect(c.precision, `${spec.name}: precision`).toBeGreaterThanOrEqual(GATE.minPrecision);
      expect(c.recall, `${spec.name}: recall`).toBeGreaterThanOrEqual(GATE.minRecall);
      expect(c.falsePositiveRate, `${spec.name}: false-positive rate`).toBeLessThanOrEqual(
        GATE.maxFalsePositiveRate,
      );
    }
  }, 240_000);

  it("embedded template is the fixture artwork's ink coverage (no silent template swap)", () => {
    // mark-template.ts is generated by scripts/gen-mark-template.mjs from
    // fixtures/deposit-mark/source/sg-return-mark.png; it must still match that
    // artwork byte-for-byte (npm run check:mark-template diffs the file itself).
    const png = PNG.sync.read(
      fs.readFileSync(path.join(REPO, "fixtures", "deposit-mark", "source", "sg-return-mark.png")),
    );
    expect(MARK_TEMPLATE_WIDTH).toBe(png.width);
    expect(MARK_TEMPLATE_HEIGHT).toBe(png.height);
    expect(MARK_TEMPLATE_SOURCE_SHA256).toMatch(/^[0-9a-f]{64}$/);

    const decoded = Buffer.from(MARK_TEMPLATE_ALPHA_BASE64, "base64");
    expect(decoded.length).toBe(png.width * png.height);
    let maxDiff = 0;
    for (let i = 0; i < decoded.length; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(decoded[i] - png.data[i * 4 + 3]));
    }
    expect(maxDiff).toBe(0);
  });

  it("barcode eligibility never reads the visual deposit-mark result", () => {
    // Eligibility is decided from the scanned barcode number only; the visual
    // detector must never change an eligibility verdict.
    const matcher = fs.readFileSync(
      path.join(REPO, "src", "lib", "eligibility", "matcher.ts"),
      "utf8",
    );
    expect(matcher).not.toMatch(/deposit-mark|detectDepositMark|DepositMarkDetection/);
  });
});
