// Benchmark for the deposit-mark analysis pass (pure pixel path).
//
// One analysis pass must stay under ~250 ms on a mid-range phone so the live
// scanner (UnifiedScanner, DEPOSIT_INTERVAL = 1500 ms, single pass in flight)
// never blocks the main thread for long. Runs in plain Node (>=22.6 strips
// TypeScript types natively); no DOM, no dependencies.
//
// The detector is an artwork template match (src/lib/deposit-mark/analyze.ts):
// its cost is roughly content-independent, dominated by the coarse proposal
// grid over mark heights x rotations. These frames are the worst-case inputs
// the detector actually receives (256 px longest side after downscaling).
//
// Usage: npm run bench:deposit

import { analyzeDepositMark, MAX_ANALYSIS_DIM } from "../src/lib/deposit-mark/analyze.ts";

const BUDGET_MS = 250;

function makeFrame(width, height, kind) {
  const data = new Uint8ClampedArray(width * height * 4);
  // Deterministic PRNG so runs are comparable
  let seed = 0x9e3779b9;
  const rand = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      let v;
      if (kind === "noise") {
        // Worst case: every pixel differs -> maximum edges and text candidates
        v = rand() * 255;
      } else if (kind === "checker") {
        v = ((x >> 1) + (y >> 1)) % 2 === 0 ? 245 : 15;
      } else if (kind === "gradient") {
        v = (x / width) * 255;
      } else {
        v = 128;
      }
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}

// Synthetic "10c SG Return"-like mark: white label panel, dark ring, dark text bars.
function makeMarkFrame(width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  const set = (x, y, v) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const i = (y * width + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = v;
    data[i + 3] = 255;
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) set(x, y, 150);
  const cx = Math.round(width / 2);
  const cy = Math.round(height / 2);
  const r = Math.round(Math.min(width, height) * 0.13);
  // white disc
  for (let y = -r; y <= r; y++)
    for (let x = -r; x <= r; x++)
      if (x * x + y * y <= r * r) set(cx + x, cy + y, 245);
  // dark ring (mark outline)
  for (let y = -r; y <= r; y++)
    for (let x = -r; x <= r; x++) {
      const d2 = x * x + y * y;
      if (d2 <= r * r && d2 >= (r - 2) * (r - 2)) set(cx + x, cy + y, 15);
    }
  // text-like "10c" bars inside the disc
  for (let i = 0; i < 4; i++) {
    const bx = cx - r * 0.5 + i * r * 0.3;
    for (let y = cy - r * 0.25; y <= cy + r * 0.25; y++)
      for (let x = bx; x <= bx + Math.max(2, r * 0.12); x++) set(Math.round(x), Math.round(y), 15);
  }
  return { data, width, height };
}

// A 1280x720 camera frame is downscaled to MAX_ANALYSIS_DIM (longest side)
// before analysis, so these are the real inputs the detector hands over.
const shortSide = Math.round((MAX_ANALYSIS_DIM * 9) / 16); // 16:9
const shortSide43 = Math.round((MAX_ANALYSIS_DIM * 3) / 4); // 4:3
const frames = [
  { name: `1280x720 camera -> ${MAX_ANALYSIS_DIM}x${shortSide} noise`, width: MAX_ANALYSIS_DIM, height: shortSide, kind: "noise" },
  { name: `1280x720 camera -> ${MAX_ANALYSIS_DIM}x${shortSide} checker`, width: MAX_ANALYSIS_DIM, height: shortSide, kind: "checker" },
  { name: `1280x960 camera -> ${MAX_ANALYSIS_DIM}x${shortSide43} noise`, width: MAX_ANALYSIS_DIM, height: shortSide43, kind: "noise" },
  { name: `1280x960 camera -> ${MAX_ANALYSIS_DIM}x${shortSide43} checker`, width: MAX_ANALYSIS_DIM, height: shortSide43, kind: "checker" },
  { name: `${MAX_ANALYSIS_DIM}x${shortSide43} gradient`, width: MAX_ANALYSIS_DIM, height: shortSide43, kind: "gradient" },
  { name: `640x480 frame -> ${MAX_ANALYSIS_DIM}x${shortSide43} solid`, width: MAX_ANALYSIS_DIM, height: shortSide43, kind: "solid" },
];

console.log(`deposit-mark analysis benchmark (MAX_ANALYSIS_DIM=${MAX_ANALYSIS_DIM}, budget ${BUDGET_MS} ms/pass)`);

let worst = 0;
let worstName = "";
for (const f of frames) {
  const frame = makeFrame(f.width, f.height, f.kind);
  // warm-up
  analyzeDepositMark(frame);
  const runs = [];
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    analyzeDepositMark(frame);
    runs.push(performance.now() - t0);
  }
  runs.sort((a, b) => a - b);
  const max = runs[runs.length - 1];
  const median = runs[Math.floor(runs.length / 2)];
  if (max > worst) {
    worst = max;
    worstName = f.name;
  }
  console.log(
    `${f.name.padEnd(38)} median ${median.toFixed(1).padStart(6)} ms  max ${max.toFixed(1).padStart(6)} ms  ${max <= BUDGET_MS ? "PASS" : "FAIL"}`,
  );
}

console.log(`\nworst pass: ${worst.toFixed(1)} ms (${worstName}) — ${worst <= BUDGET_MS ? "within" : "OVER"} ${BUDGET_MS} ms budget`);

// Sanity check the template matcher still reacts to a mark-like frame. This is a
// synthetic sanity frame only (a plain circle + bars, not the real artwork) —
// accuracy (precision/recall against the labelled fixture sets) is measured by
// `npm run measure:deposit` / `npm run check:deposit` and recorded in
// docs/DEPOSIT-MARK-ACCURACY.md.
const mark = analyzeDepositMark(makeMarkFrame(256, 144));
console.log(
  `synthetic mark-like frame: detected=${mark.detected} confidence=${mark.confidence.toFixed(2)} signals=${JSON.stringify(mark.signals)}`,
);
if (worst > BUDGET_MS) {
  console.error("FAIL: deposit-mark analysis exceeds budget; lower MAX_ANALYSIS_DIM or raise DEPOSIT_INTERVAL.");
  process.exit(1);
}
