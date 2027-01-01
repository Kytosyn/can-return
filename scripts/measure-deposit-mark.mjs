// Accuracy measurement for the SG Return deposit-mark detector.
//
// Runs analyzeDepositMark() over every labelled fixture in
// fixtures/deposit-mark/manifest.json and prints, for each threshold in the
// 0.20–0.80 sweep (0.05 steps): TP / FP / FN / TN, precision, recall, F1 —
// plus the worst false-positive fixtures at the shipped threshold.
//
// Usage:
//   npm run measure:deposit                     # current detector, threshold sweep
//   npm run measure:deposit -- --analyze <path-to-analyze.ts>
//                                               # measure another analyzer build
//                                               # (e.g. an open PR branch)
//
// `--analyze` imports any module that exports analyzeDepositMark(input[, threshold]).
// If the module has no score-threshold export (a decision-rule build), the
// script runs one rule instead of a sweep and says so.
//
// Exit code 0 on success (the table is informational; it does not fail on low
// accuracy). Exit 1 if the fixture set or analyzer is missing/unreadable.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PNG } from "pngjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, "..");
const FIXTURES = path.join(REPO, "fixtures", "deposit-mark");
const MANIFEST = path.join(FIXTURES, "manifest.json");

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function fmt(n, digits = 3) {
  return Number.isFinite(n) ? n.toFixed(digits) : "n/a";
}

function prf(tp, fp, fn) {
  const precision = tp + fp > 0 ? tp / (tp + fp) : null; // null = undefined (no positives predicted)
  const recall = tp + fn > 0 ? tp / (tp + fn) : null;
  const f1 =
    precision != null && recall != null && precision + recall > 0
      ? (2 * precision * recall) / (precision + recall)
      : 0;
  return { precision, recall, f1 };
}

function loadFixtures() {
  if (!fs.existsSync(MANIFEST)) {
    console.error(`missing ${path.relative(REPO, MANIFEST)} — run npm run fixtures:deposit first`);
    process.exit(1);
  }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
  return manifest.fixtures.map((fx) => {
    const abs = path.join(FIXTURES, fx.file);
    const png = PNG.sync.read(fs.readFileSync(abs));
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

function summarize(fixtures, outcomes) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  const fps = [];
  const fns = [];
  fixtures.forEach((fx, i) => {
    const detected = outcomes[i];
    if (fx.label === "positive") {
      if (detected) tp++;
      else {
        fn++;
        fns.push({ file: fx.file, conf: fx.conf ?? 0 });
      }
    } else if (detected) {
      fp++;
      fps.push({ file: fx.file, conf: fx.conf ?? 0, cls: fx.class });
    } else tn++;
  });
  return { tp, fp, fn, tn, ...prf(tp, fp, fn), fps, fns };
}

function printClassBreakdown(fixtures, outcomes) {
  const posClasses = new Map();
  const negClasses = new Map();
  fixtures.forEach((fx, i) => {
    const bucket = fx.label === "positive" ? posClasses : negClasses;
    if (!bucket.has(fx.class)) bucket.set(fx.class, { n: 0, hit: 0 });
    const b = bucket.get(fx.class);
    b.n++;
    if (outcomes[i]) b.hit++;
  });
  console.log("\nper-class breakdown at the shipped operating point");
  console.log("  positive classes — recall");
  for (const [cls, b] of [...posClasses.entries()].sort()) {
    console.log(`    ${cls.padEnd(18)} n=${String(b.n).padStart(2)}  detected ${b.hit}/${b.n}  recall ${fmt(b.hit / b.n)}`);
  }
  console.log("  negative classes — false-positive rate (lower is better)");
  for (const [cls, b] of [...negClasses.entries()].sort()) {
    console.log(`    ${cls.padEnd(18)} n=${String(b.n).padStart(2)}  FP ${b.hit}/${b.n}  fp-rate ${fmt(b.hit / b.n)}`);
  }
}

function printFailures(res, n = 12) {
  const worstFps = res.fps.sort((a, b) => b.conf - a.conf).slice(0, n);
  console.log(`\nworst false positives (negatives reported detected:true) at shipped rule — top ${worstFps.length} of ${res.fps.length}:`);
  if (worstFps.length === 0) console.log("  (none)");
  for (const f of worstFps) console.log(`  conf ${fmt(f.conf)}  ${f.file}  [${f.cls}]`);
  const worstFns = res.fns.sort((a, b) => a.conf - b.conf).slice(0, n);
  console.log(`\nfalse negatives (positives reported detected:false) — top ${worstFns.length} of ${res.fns.length}:`);
  if (worstFns.length === 0) console.log("  (none)");
  for (const f of worstFns) console.log(`  conf ${fmt(f.conf)}  ${f.file}`);
}

async function main() {
  const fixtures = loadFixtures();
  const nPos = fixtures.filter((f) => f.label === "positive").length;
  const nNeg = fixtures.filter((f) => f.label === "negative").length;
  const { mod, abs } = await loadAnalyzer(arg("--analyze"));
  const analyze = mod.analyzeDepositMark;

  console.log(`deposit-mark accuracy measurement`);
  console.log(`  fixtures: ${path.relative(REPO, FIXTURES)} (${nPos} positives, ${nNeg} negatives)`);
  console.log(`  analyzer: ${path.relative(REPO, abs)}`);

  const thresholdExport =
    "CONFIDENCE_THRESHOLD" in mod
      ? { name: "CONFIDENCE_THRESHOLD", value: mod.CONFIDENCE_THRESHOLD }
      : "UNVALIDATED_CONFIDENCE_THRESHOLD" in mod
        ? { name: "UNVALIDATED_CONFIDENCE_THRESHOLD", value: mod.UNVALIDATED_CONFIDENCE_THRESHOLD }
        : null;

  if (thresholdExport) {
    const shipped = thresholdExport.value;
    const thresholds = [];
    for (let t = 0.2; t <= 0.8 + 1e-9; t += 0.05) thresholds.push(Math.round(t * 100) / 100);
    if (!thresholds.includes(Math.round(shipped * 100) / 100)) thresholds.push(shipped);
    thresholds.sort((a, b) => a - b);

    console.log(`  mode: threshold sweep (shipped ${thresholdExport.name} = ${shipped})`);
    console.log(`\nthreshold   TP   FP   FN   TN   precision  recall     F1`);
    let shippedRes = null;
    let shippedOutcomes = null;

    const runAt = (t) => {
      const outcomes = fixtures.map((fx) => {
        const r = analyze(fx.pixels, t);
        fx.conf = r.confidence;
        return r.detected;
      });
      return { outcomes, res: summarize(fixtures, outcomes) };
    };

    for (const t of thresholds) {
      const { res } = runAt(t);
      const mark = Math.abs(t - shipped) < 1e-9 ? "  <- shipped" : "";
      console.log(
        `${t.toFixed(2).padEnd(9)} ${String(res.tp).padStart(3)}  ${String(res.fp).padStart(3)}  ${String(res.fn).padStart(3)}  ${String(res.tn).padStart(3)}   ${fmt(res.precision).padEnd(8)}  ${fmt(res.recall).padEnd(7)}  ${fmt(res.f1)}${mark}`,
      );
      if (Math.abs(t - shipped) < 1e-9) {
        shippedRes = res;
        shippedOutcomes = runAt(t).outcomes;
      }
    }

    if (!shippedRes) {
      // shipped threshold not a multiple of 0.05; compute explicitly
      const { res, outcomes } = runAt(shipped);
      shippedRes = res;
      shippedOutcomes = outcomes;
    }

    console.log(
      `\nshipped threshold ${shipped}: TP=${shippedRes.tp} FP=${shippedRes.fp} FN=${shippedRes.fn} TN=${shippedRes.tn} ` +
        `precision=${fmt(shippedRes.precision)} recall=${fmt(shippedRes.recall)} F1=${fmt(shippedRes.f1)} ` +
        `(FP rate on negatives ${fmt(shippedRes.fp / (shippedRes.fp + shippedRes.tn))})`,
    );
    printFailures(shippedRes);
    printClassBreakdown(fixtures, shippedOutcomes);
  } else {
    console.log(`  mode: single decision rule (this analyzer exposes no score threshold; sweep not applicable)`);
    const outcomes = fixtures.map((fx) => {
      const r = analyze(fx.pixels);
      fx.conf = r.confidence ?? 0;
      return r.detected;
    });
    const res = summarize(fixtures, outcomes);
    console.log(`\nrule result: TP=${res.tp} FP=${res.fp} FN=${res.fn} TN=${res.tn}`);
    console.log(`precision=${fmt(res.precision)} recall=${fmt(res.recall)} F1=${fmt(res.f1)}`);
    printFailures(res);
    printClassBreakdown(fixtures, outcomes);
  }

  console.log("\nnote: fixture images are synthetic composites of the public bcrs.sg mark artwork (see fixtures/deposit-mark/README.md); numbers measure the detector on these frames, not field photos.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
