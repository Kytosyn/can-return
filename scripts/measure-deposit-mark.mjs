// Accuracy measurement + CI gate for the SG Return deposit-mark detector.
//
// Runs analyzeDepositMark() once per labelled fixture over BOTH sets:
//   fixtures/deposit-mark           — calibration set (56 positives, 52 negatives)
//   fixtures/deposit-mark-heldout   — separate held-out set (30 positives, 30 negatives)
// and prints, per set: the confusion matrix at the shipped threshold, a
// threshold sweep, the worst false positives / false negatives and a per-class
// breakdown. Each frame is analysed once; the sweep re-thresholds the recorded
// confidence.
//
// Usage:
//   npm run measure:deposit                 # print tables (informational)
//   npm run check:deposit                   # same + fail (exit 1) if the accuracy
//                                           # gate misses: precision < 0.90,
//                                           # recall < 0.80 or FPR > 0.10 on either set
//   npm run measure:deposit -- --analyze <path-to-analyze.ts>
//                                           # measure another analyzer build
//
// `--analyze` imports any module that exports analyzeDepositMark(input[, threshold]).
// If the module exposes no score-threshold export, the sweep is replaced by the
// single shipped rule.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PNG } from "pngjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, "..");

/** Acceptance gate (card t_d6ddc97c). */
const GATE = { minPrecision: 0.9, minRecall: 0.8, maxFalsePositiveRate: 0.1 };

const SETS = [
  { name: "fixtures/deposit-mark (calibration)", dir: path.join(REPO, "fixtures", "deposit-mark") },
  { name: "fixtures/deposit-mark-heldout (held-out)", dir: path.join(REPO, "fixtures", "deposit-mark-heldout") },
];

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const fmt = (n, digits = 3) => (Number.isFinite(n) ? n.toFixed(digits) : "n/a");

function prf(tp, fp, fn) {
  const precision = tp + fp > 0 ? tp / (tp + fp) : null; // null = undefined (nothing predicted positive)
  const recall = tp + fn > 0 ? tp / (tp + fn) : null;
  const f1 =
    precision != null && recall != null && precision + recall > 0
      ? (2 * precision * recall) / (precision + recall)
      : 0;
  return { precision, recall, f1 };
}

function loadSet(dir) {
  const manifestPath = path.join(dir, "manifest.json");
  if (!fs.existsSync(manifestPath)) return null;
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  return manifest.fixtures.map((fx) => {
    const png = PNG.sync.read(fs.readFileSync(path.join(dir, fx.file)));
    return {
      ...fx,
      pixels: {
        data: new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.length),
        width: png.width,
        height: png.height,
      },
    };
  });
}

async function loadAnalyzer(analyzeArg) {
  const rel = analyzeArg ?? path.join("src", "lib", "deposit-mark", "analyze.ts");
  const abs = path.isAbsolute(rel) ? rel : path.join(REPO, rel);
  if (!fs.existsSync(abs)) {
    console.error(`analyzer not found: ${abs}`);
    process.exit(1);
  }
  const mod = await import(pathToFileURL(abs).href);
  if (typeof mod.analyzeDepositMark !== "function") {
    console.error(`${abs} does not export analyzeDepositMark`);
    process.exit(1);
  }
  return { mod, abs };
}

function summarize(fixtures, threshold) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  const fps = [];
  const fns = [];
  for (const fx of fixtures) {
    const detected = fx.confidence >= threshold;
    if (fx.label === "positive") {
      if (detected) tp++;
      else {
        fn++;
        fns.push({ file: fx.file, conf: fx.confidence });
      }
    } else if (detected) {
      fp++;
      fps.push({ file: fx.file, conf: fx.confidence, cls: fx.class });
    } else tn++;
  }
  const fpr = fp + tn > 0 ? fp / (fp + tn) : 0;
  return { tp, fp, fn, tn, fpr, ...prf(tp, fp, fn), fps, fns };
}

function printConfusion(res) {
  console.log("  confusion matrix (rows = labelled, columns = detector):");
  console.log("                     detected=true   detected=false");
  console.log(`    mark present     TP=${String(res.tp).padStart(3)}            FN=${String(res.fn).padStart(3)}`);
  console.log(`    mark absent      FP=${String(res.fp).padStart(3)}            TN=${String(res.tn).padStart(3)}`);
}

function printFailures(res, n = 10) {
  const worstFps = res.fps.sort((a, b) => b.conf - a.conf).slice(0, n);
  console.log(`\n  worst false positives at the shipped threshold — top ${worstFps.length} of ${res.fps.length}:`);
  if (worstFps.length === 0) console.log("    (none)");
  for (const f of worstFps) console.log(`    score ${fmt(f.conf)}  ${f.file}  [${f.cls}]`);
  const worstFns = res.fns.sort((a, b) => a.conf - b.conf).slice(0, n);
  console.log(`  false negatives (positives below the threshold) — top ${worstFns.length} of ${res.fns.length}:`);
  if (worstFns.length === 0) console.log("    (none)");
  for (const f of worstFns) console.log(`    score ${fmt(f.conf)}  ${f.file}`);
}

function printClassBreakdown(fixtures, threshold) {
  const posClasses = new Map();
  const negClasses = new Map();
  for (const fx of fixtures) {
    const hit = fx.confidence >= threshold;
    const bucket = fx.label === "positive" ? posClasses : negClasses;
    if (!bucket.has(fx.class)) bucket.set(fx.class, { n: 0, hit: 0 });
    const b = bucket.get(fx.class);
    b.n++;
    if (hit) b.hit++;
  }
  console.log("\n  per-class breakdown at the shipped threshold");
  console.log("    positive classes — recall");
  for (const [cls, b] of [...posClasses.entries()].sort()) {
    console.log(`      ${cls.padEnd(26)} n=${String(b.n).padStart(2)}  detected ${b.hit}/${b.n}  recall ${fmt(b.hit / b.n)}`);
  }
  console.log("    negative classes — false-positive rate (lower is better)");
  for (const [cls, b] of [...negClasses.entries()].sort()) {
    console.log(`      ${cls.padEnd(26)} n=${String(b.n).padStart(2)}  FP ${b.hit}/${b.n}  fp-rate ${fmt(b.hit / b.n)}`);
  }
}

async function main() {
  const check = process.argv.includes("--check");
  const { mod, abs } = await loadAnalyzer(arg("--analyze"));
  const analyze = mod.analyzeDepositMark;
  const shipped =
    "CONFIDENCE_THRESHOLD" in mod ? mod.CONFIDENCE_THRESHOLD : null;

  console.log("deposit-mark accuracy measurement");
  console.log(`  analyzer: ${path.relative(REPO, abs)}`);
  console.log(`  shipped threshold: ${shipped == null ? "(none exported)" : shipped}`);

  const results = [];
  for (const set of SETS) {
    const fixtures = loadSet(set.dir);
    if (!fixtures) {
      console.error(`missing manifest for ${set.name} — run npm run fixtures:deposit${set.name.includes("heldout") ? " / npm run fixtures:heldout" : ""}`);
      process.exit(1);
    }
    const nPos = fixtures.filter((f) => f.label === "positive").length;
    const nNeg = fixtures.filter((f) => f.label === "negative").length;

    const t0 = performance.now();
    let maxMs = 0;
    for (const fx of fixtures) {
      const f0 = performance.now();
      const r = analyze(fx.pixels, undefined, { budgetMs: Infinity });
      const dt = performance.now() - f0;
      if (dt > maxMs) maxMs = dt;
      fx.confidence = r.confidence ?? 0;
      fx.detected = r.detected;
    }
    const ms = performance.now() - t0;

    console.log(`\n=== ${set.name}`);
    console.log(`  ${fixtures.length} frames (${nPos} positives, ${nNeg} negatives) · analysed in ${Math.round(ms)} ms (avg ${(ms / fixtures.length).toFixed(0)} ms/frame, max ${Math.round(maxMs)} ms)`);

    const threshold = shipped ?? 0.5;
    const res = summarize(fixtures, threshold);
    printConfusion(res);
    console.log(
      `  at threshold ${threshold}: TP=${res.tp} FP=${res.fp} FN=${res.fn} TN=${res.tn} → ` +
        `precision=${fmt(res.precision)} recall=${fmt(res.recall)} F1=${fmt(res.f1)} ` +
        `false-positive rate=${fmt(res.fpr)} accuracy=${fmt((res.tp + res.tn) / fixtures.length)}`,
    );

    if (shipped != null) {
      console.log("\n  threshold sweep (confidence >= t → detected)");
      console.log("    threshold   TP   FP   FN   TN   precision  recall     F1     FPR");
      const thresholds = [];
      for (let t = 0.3; t <= 0.85 + 1e-9; t += 0.05) thresholds.push(Math.round(t * 100) / 100);
      if (!thresholds.includes(shipped)) thresholds.push(shipped);
      thresholds.sort((a, b) => a - b);
      for (const t of thresholds) {
        const r = summarize(fixtures, t);
        const mark = Math.abs(t - shipped) < 1e-9 ? "  <- shipped" : "";
        console.log(
          `    ${t.toFixed(2).padEnd(9)} ${String(r.tp).padStart(3)}  ${String(r.fp).padStart(3)}  ${String(r.fn).padStart(3)}  ${String(r.tn).padStart(3)}   ${fmt(r.precision).padEnd(8)}  ${fmt(r.recall).padEnd(7)}  ${fmt(r.f1)}  ${fmt(r.fpr)}${mark}`,
        );
      }
    }

    printFailures(res);
    printClassBreakdown(fixtures, threshold);
    results.push({ set: set.name, res, total: fixtures.length });
  }

  console.log("\nnote: fixture images are synthetic composites of the public bcrs.sg mark artwork (calibration) and procedurally varied warps/lighting/camera/print contexts of the same artwork plus fresh negatives (held-out); see fixtures/*/README.md. Numbers measure the detector on these frames, not field photos.");

  if (check) {
    console.log("\n=== accuracy gate (CI): precision >= 0.90, recall >= 0.80, false-positive rate <= 0.10 on BOTH sets");
    let failed = false;
    for (const { set, res } of results) {
      const checks = [
        ["precision", res.precision ?? 0, GATE.minPrecision, ">="],
        ["recall", res.recall ?? 0, GATE.minRecall, ">="],
        ["false-positive rate", res.fpr, GATE.maxFalsePositiveRate, "<="],
      ];
      for (const [name, value, limit, op] of checks) {
        const ok = op === ">=" ? value >= limit : value <= limit;
        console.log(`  ${ok ? "PASS" : "FAIL"}  ${set}  ${name} ${fmt(value)} ${op} ${limit}`);
        if (!ok) failed = true;
      }
    }
    if (failed) {
      console.error("\nFAIL: deposit-mark accuracy gate missed.");
      process.exit(1);
    }
    console.log("gate passed.");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
