import type { DepositMarkDetection } from "./types";
import {
  MARK_TEMPLATE_ALPHA_BASE64,
  MARK_TEMPLATE_HEIGHT,
  MARK_TEMPLATE_WIDTH,
} from "./mark-template.ts";

/**
 * SG Return deposit-mark analysis: template match against the mark's own
 * artwork (the three-arrow ring plus the "10c / SG / RETURN" lettering).
 *
 * Pure, DOM-free computation over already-scaled RGBA pixels so it can be
 * measured/benchmarked in Node against the labelled fixture sets
 * (fixtures/deposit-mark, fixtures/deposit-mark-heldout) with
 * `npm run measure:deposit` and synthetic frames with `npm run bench:deposit`.
 *
 * Decision rule (replaces the old shape/contrast heuristic, which flagged 49 of
 * 52 images without the mark):
 *
 *   confidence = (artworkMatch + letteringMatch) / 2
 *   detected   = confidence >= CONFIDENCE_THRESHOLD
 *
 * where, over the best multi-scale/multi-rotation placement found,
 *   artworkMatch   = normalised cross-correlation (NCC) between the frame and
 *                    the mark's ink-coverage template over the whole mark area
 *                    (mask radius MASK_FRACTION x mark height), and
 *   letteringMatch = NCC over the inner lettering core only
 *                    (radius LETTERING_CORE_FRACTION x mark height) — the part
 *                    a generic three-arrow recycle logo or roundel does not
 *                    have.
 *
 * Search: a smoothed coarse NCC grid over mark heights x 5 rotations proposes
 * candidates; each candidate is hill-climbed at mid resolution (frame blurred
 * to match the template cell size), the top three get a rotation re-sweep
 * (the arrow ring's 3-fold symmetry has local optima), and the top two get a
 * fine-resolution hill climb. Worst-case frames are bounded by
 * ANALYSIS_BUDGET_MS; the frame is expected to be <= MAX_ANALYSIS_DIM on its
 * longest side (detector.ts downscales).
 *
 * The template is the official SG Return 10c mark artwork
 * (fixtures/deposit-mark/source/sg-return-mark.png, © BCRS Ltd.), embedded as
 * its ink-coverage bitmap in mark-template.ts — see that file and
 * docs/DEPOSIT-MARK-ACCURACY.md for provenance and the measured accuracy.
 *
 * All processing runs client-side — no data leaves the device.
 */

/** Longest side of the frame that should be analysed (downscaled before this). */
export const MAX_ANALYSIS_DIM = 256;

/**
 * Wall-clock budget for one analysis pass (ms). Typical frames take ~20-120 ms;
 * this cap stops the search early on a slow device so one pass cannot blow the
 * ~250 ms budget in the live scanner. Stopping early can only drop candidates,
 * i.e. it errs toward "not detected".
 */
export const ANALYSIS_BUDGET_MS = 220;

/**
 * Threshold on the combined confidence (mean of the whole-mark and
 * lettering-core NCC scores). Calibrated on fixtures/deposit-mark only; the
 * separate held-out set (fixtures/deposit-mark-heldout) is measured with the
 * same value. Confusion matrices and the sweep are in
 * docs/DEPOSIT-MARK-ACCURACY.md; `npm run measure:deposit -- --check` and
 * src/lib/deposit-mark/analyze.test.ts fail if precision < 0.90, recall < 0.80
 * or false-positive rate > 0.10 on either set.
 */
export const CONFIDENCE_THRESHOLD = 0.6;

/** Radius of the template mask as a fraction of the mark's visible height. */
export const MASK_FRACTION = 0.56;

/** Radius of the lettering core (the "10c / SG / RETURN" text block). */
export const LETTERING_CORE_FRACTION = 0.35;

/** Mark heights searched, in analysis pixels (geometric steps). */
const MIN_MARK_HEIGHT = 28;
const MAX_MARK_HEIGHT = 210;
const HEIGHT_RATIO = 1.18;

/** Coarse proposal grid. */
const COARSE_ROTATIONS = [-40, -20, 0, 20, 40];
const COARSE_GRID = 6;
const COARSE_MIN_SCORE = 0.45;
const MAX_CANDIDATES = 12;

/** Refinement settings. */
const MID_GRID = 24;
const MID_BUDGET = 60;
const ROTATION_SWEEP_CANDIDATES = 3;
const FINE_CANDIDATES = 2;
const FINE_MAX_GRID = 60;
const FINE_BUDGET = 90;

export interface DepositMarkPixels {
  /** RGBA bytes (length = width * height * 4). */
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

export interface AnalyzeOptions {
  /**
   * Wall-clock budget for the search, in ms (default ANALYSIS_BUDGET_MS).
   * Pass Infinity to disable the early stop — the labelled-fixture measurement
   * (scripts/measure-deposit-mark.mjs, analyze.test.ts) does this so a slow
   * machine cannot change a measured result.
   */
  budgetMs?: number;
}

// ---------------------------------------------------------------------------
// Embedded template (alpha coverage of the SG Return 10c mark artwork)
// ---------------------------------------------------------------------------

const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function decodeBase64(input: string): Uint8Array {
  const out = new Uint8Array(Math.floor((input.length * 3) / 4));
  let o = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < input.length; i++) {
    if (input[i] === "=") break;
    const v = B64_ALPHABET.indexOf(input[i]);
    if (v < 0) continue;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  return out.subarray(0, o);
}

/** Ink coverage of the mark artwork, 0..1, row-major ART_W x ART_H. */
const ART_W = MARK_TEMPLATE_WIDTH;
const ART_H = MARK_TEMPLATE_HEIGHT;
const ART_ALPHA: Float32Array = (() => {
  const bytes = decodeBase64(MARK_TEMPLATE_ALPHA_BASE64);
  const out = new Float32Array(ART_W * ART_H);
  for (let i = 0; i < out.length; i++) out[i] = (bytes[i] ?? 0) / 255;
  return out;
})();

/** Bilinear ink coverage of the artwork at pixel coordinates (fx, fy). */
function alphaAt(fx: number, fy: number): number {
  if (fx < -0.5 || fy < -0.5 || fx > ART_W - 0.5 || fy > ART_H - 0.5) return 0;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const at = (xx: number, yy: number): number =>
    xx < 0 || yy < 0 || xx >= ART_W || yy >= ART_H ? 0 : ART_ALPHA[yy * ART_W + xx];
  const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
  const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;
  return a + (b - a) * ty;
}

// ---------------------------------------------------------------------------
// Template grids
// ---------------------------------------------------------------------------

interface MarkTemplate {
  /** Number of grid samples. */
  n: number;
  /** Flat [dx, dy, ink] triplets relative to the mark centre (px). */
  offsets: Float32Array;
  /** Mask radius in px (MASK_FRACTION * height). */
  radius: number;
}

/**
 * Template grid of up to N x N samples over the mark's mask circle for a mark
 * of visible height `h` (px) rotated by `rotDeg`. Samples are cell-averaged so
 * a coarse grid approximates the frame once it is blurred to the same cell
 * size.
 */
function buildTemplate(
  h: number,
  rotDeg: number,
  n: number,
  cache: Map<string, MarkTemplate>,
): MarkTemplate {
  const key = `${h.toFixed(2)}|${rotDeg.toFixed(2)}|${n}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const radius = MASK_FRACTION * h;
  const scale = h / ART_H;
  const rad = (rotDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const step = (2 * radius) / n;
  const q = step * 0.3;
  const cxArt = (ART_W - 1) / 2;
  const cyArt = (ART_H - 1) / 2;
  const pts: number[] = [];
  for (let j = 0; j < n; j++) {
    const y = -radius + (j + 0.5) * step;
    for (let i = 0; i < n; i++) {
      const x = -radius + (i + 0.5) * step;
      if (x * x + y * y > radius * radius) continue;
      const at = (xx: number, yy: number): number => {
        const ax = (xx * cos + yy * sin) / scale + cxArt;
        const ay = (-xx * sin + yy * cos) / scale + cyArt;
        return alphaAt(ax, ay);
      };
      const v = (at(x, y) * 2 + at(x - q, y) + at(x + q, y) + at(x, y - q) + at(x, y + q)) / 6;
      pts.push(x, y, v);
    }
  }
  const t: MarkTemplate = {
    n: pts.length / 3,
    offsets: Float32Array.from(pts),
    radius,
  };
  cache.set(key, t);
  return t;
}

// ---------------------------------------------------------------------------
// Frame prep and correlation
// ---------------------------------------------------------------------------

/** Summed-area table, (w+1) x (h+1) layout, Float64 for exactness. */
function buildIntegral(gray: Float32Array, w: number, h: number): Float64Array {
  const iw = w + 1;
  const out = new Float64Array(iw * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    const base = y * w;
    const prev = y * iw;
    const cur = (y + 1) * iw;
    for (let x = 0; x < w; x++) {
      row += gray[base + x];
      out[cur + x + 1] = out[prev + x + 1] + row;
    }
  }
  return out;
}

/** Box blur of the frame with the given radius, from a precomputed integral. */
function boxBlurFromIntegral(
  integral: Float64Array,
  w: number,
  h: number,
  radius: number,
): Float32Array {
  const out = new Float32Array(w * h);
  const r = radius < 1 ? 1 : radius;
  const iw = w + 1;
  for (let y = 0; y < h; y++) {
    const y0 = y - r < 0 ? 0 : y - r;
    const y1 = y + r + 1 > h ? h : y + r + 1;
    for (let x = 0; x < w; x++) {
      const x0 = x - r < 0 ? 0 : x - r;
      const x1 = x + r + 1 > w ? w : x + r + 1;
      const s =
        integral[y1 * iw + x1] -
        integral[y0 * iw + x1] -
        integral[y1 * iw + x0] +
        integral[y0 * iw + x0];
      out[y * w + x] = s / ((y1 - y0) * (x1 - x0));
    }
  }
  return out;
}

/** Normalised cross-correlation with nearest-frame sampling (coarse grid). */
function nccNearest(
  f: Float32Array,
  w: number,
  h: number,
  t: MarkTemplate,
  cx: number,
  cy: number,
): number {
  const o = t.offsets;
  const n = t.n;
  let st = 0;
  let stt = 0;
  let sf = 0;
  let sff = 0;
  let stf = 0;
  let cnt = 0;
  for (let m = 0, k = 0; k < n; k++, m += 3) {
    const x = Math.round(cx + o[m]);
    const y = Math.round(cy + o[m + 1]);
    if (x < 0 || x >= w || y < 0 || y >= h) continue;
    const v = o[m + 2];
    const p = f[y * w + x];
    st += v;
    stt += v * v;
    sf += p;
    sff += p * p;
    stf += v * p;
    cnt++;
  }
  if (cnt < n * 0.6) return -1;
  const varT = stt - (st * st) / cnt;
  const varF = sff - (sf * sf) / cnt;
  if (varT <= 1e-9 || varF <= 1e-9) return 0;
  // ink is dark: a good match is a negative correlation between ink coverage
  // and frame lightness, so negate.
  return -((stf - (st * sf) / cnt) / Math.sqrt(varT * varF));
}

/**
 * Normalised cross-correlation with bilinear frame sampling. When `maxRadius`
 * is given, only template samples inside that radius contribute (lettering
 * core).
 */
function nccBilinear(
  g: Float32Array,
  w: number,
  h: number,
  t: MarkTemplate,
  cx: number,
  cy: number,
  maxRadius = 0,
): number {
  const o = t.offsets;
  const n = t.n;
  const r2 = maxRadius > 0 ? maxRadius * maxRadius : 0;
  let st = 0;
  let stt = 0;
  let sf = 0;
  let sff = 0;
  let stf = 0;
  let cnt = 0;
  for (let m = 0, k = 0; k < n; k++, m += 3) {
    const ox = o[m];
    const oy = o[m + 1];
    if (r2 > 0 && ox * ox + oy * oy > r2) continue;
    const px = cx + ox;
    const py = cy + oy;
    if (px < 0 || py < 0 || px >= w - 1 || py >= h - 1) continue;
    const x0 = px | 0;
    const y0 = py | 0;
    const tx = px - x0;
    const ty = py - y0;
    const b0 = y0 * w + x0;
    const p =
      (g[b0] * (1 - tx) + g[b0 + 1] * tx) * (1 - ty) +
      (g[b0 + w] * (1 - tx) + g[b0 + w + 1] * tx) * ty;
    const v = o[m + 2];
    st += v;
    stt += v * v;
    sf += p;
    sff += p * p;
    stf += v * p;
    cnt++;
  }
  const minCount = r2 > 0 ? Math.max(8, n * 0.05) : n * 0.6;
  if (cnt < minCount) return -1;
  const varT = stt - (st * st) / cnt;
  const varF = sff - (sf * sf) / cnt;
  if (varT <= 1e-9 || varF <= 1e-9) return 0;
  return -((stf - (st * sf) / cnt) / Math.sqrt(varT * varF));
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

interface Hypothesis {
  height: number;
  rotation: number;
  cx: number;
  cy: number;
  /** Whole-mark NCC. */
  full: number;
  /** Lettering-core NCC. */
  inner: number;
  /** Decision score: mean of full and inner. */
  combined: number;
}

interface Placement {
  height: number;
  rotation: number;
  cx: number;
  cy: number;
}

interface CoarseCandidate extends Placement {
  score: number;
}

interface SearchResult {
  best: Hypothesis | null;
}

function geometricHeights(lo: number, hi: number, ratio: number): number[] {
  const out: number[] = [];
  for (let v = lo; v <= hi * 1.0001; v *= ratio) out.push(v);
  return out;
}

function fineGridSize(h: number): number {
  return Math.min(FINE_MAX_GRID, Math.max(16, Math.round((2 * MASK_FRACTION * h) / 1.5)));
}

function searchFrame(gray: Float32Array, w: number, h: number, deadline: number): SearchResult {
  const integral = buildIntegral(gray, w, h);
  const blurCache = new Map<number, Float32Array>();
  const getBlur = (radius: number): Float32Array => {
    const r = radius < 1 ? 1 : radius;
    let b = blurCache.get(r);
    if (!b) {
      b = boxBlurFromIntegral(integral, w, h, r);
      blurCache.set(r, b);
    }
    return b;
  };
  const tmplCache = new Map<string, MarkTemplate>();

  const maxHeight = Math.min(MAX_MARK_HEIGHT, Math.min(w, h) / (2 * MASK_FRACTION));
  if (maxHeight < MIN_MARK_HEIGHT) return { best: null };
  const heights = geometricHeights(MIN_MARK_HEIGHT, maxHeight, HEIGHT_RATIO);
  if (heights.length && heights[heights.length - 1] < maxHeight * 0.94) heights.push(maxHeight);

  // --- coarse proposal -----------------------------------------------------
  const candidates: CoarseCandidate[] = [];
  for (const hs of heights) {
    if (performance.now() > deadline) break;
    const t0 = buildTemplate(hs, 0, COARSE_GRID, tmplCache);
    const cell = (2 * MASK_FRACTION * hs) / COARSE_GRID;
    const blurred = getBlur(Math.round(cell / 2));
    const stepPos = Math.max(2, Math.round(hs / 10));
    for (const rot of COARSE_ROTATIONS) {
      const t = rot === 0 ? t0 : buildTemplate(hs, rot, COARSE_GRID, tmplCache);
      const r = t.radius;
      const loX = Math.ceil(r - 1);
      const hiX = Math.floor(w - r + 1);
      const loY = Math.ceil(r - 1);
      const hiY = Math.floor(h - r + 1);
      for (let cy = loY; cy <= hiY; cy += stepPos) {
        for (let cx = loX; cx <= hiX; cx += stepPos) {
          const s = nccNearest(blurred, w, h, t, cx, cy);
          if (s > COARSE_MIN_SCORE) candidates.push({ score: s, height: hs, rotation: rot, cx, cy });
        }
      }
    }
  }
  if (candidates.length === 0) return { best: null };

  candidates.sort((a, b) => b.score - a.score);
  const kept: CoarseCandidate[] = [];
  for (const c of candidates) {
    const dup = kept.some(
      (k) =>
        Math.hypot(k.cx - c.cx, k.cy - c.cy) < 0.3 * Math.min(k.height, c.height) &&
        Math.abs(Math.log(k.height / c.height)) < 0.18 &&
        Math.abs(k.rotation - c.rotation) < 22,
    );
    if (dup) continue;
    kept.push(c);
    if (kept.length >= MAX_CANDIDATES) break;
  }

  // --- hill climbing -------------------------------------------------------
  interface State extends Placement {
    score: number;
  }

  const climb = (
    start: Placement,
    evaluate: (p: Placement) => number,
    steps: { pos: number; rot: number; scale: number; passes: number },
    budget: number,
  ): State => {
    let cur: State = { ...start, score: evaluate(start) };
    let evals = 1;
    let sp = steps.pos;
    let sr = steps.rot;
    let ss = steps.scale;
    for (let pass = 0; pass < steps.passes && evals < budget; pass++) {
      let improved = true;
      while (improved && evals < budget) {
        improved = false;
        const tryMove = (next: Placement): void => {
          if (evals >= budget) return;
          if (
            next.height < 16 ||
            next.height > maxHeight * 1.15 ||
            Math.abs(next.rotation) > 70
          ) {
            return;
          }
          evals++;
          const s = evaluate(next);
          if (s > cur.score + 1e-6) {
            cur = { ...next, score: s };
            improved = true;
          }
        };
        tryMove({ ...cur, cx: cur.cx + sp });
        tryMove({ ...cur, cx: cur.cx - sp });
        tryMove({ ...cur, cy: cur.cy + sp });
        tryMove({ ...cur, cy: cur.cy - sp });
        tryMove({ ...cur, rotation: cur.rotation + sr });
        tryMove({ ...cur, rotation: cur.rotation - sr });
        tryMove({ ...cur, height: cur.height * (1 + ss) });
        tryMove({ ...cur, height: cur.height * (1 - ss) });
      }
      sp = Math.max(0.5, sp / 2);
      sr = Math.max(0.5, sr / 2);
      ss = Math.max(0.01, ss / 2);
    }
    return cur;
  };

  // --- phase A: mid-resolution climb (blur matched to the template cell) ----
  const evalMid = (p: Placement): number => {
    const cell = (2 * MASK_FRACTION * p.height) / MID_GRID;
    const f = getBlur(Math.round(cell / 2));
    return nccBilinear(f, w, h, buildTemplate(p.height, p.rotation, MID_GRID, tmplCache), p.cx, p.cy);
  };

  const phaseA: State[] = [];
  for (const c of kept) {
    if (performance.now() > deadline) break;
    phaseA.push(
      climb(
        { height: c.height, rotation: c.rotation, cx: c.cx, cy: c.cy },
        evalMid,
        { pos: Math.max(2, Math.round(0.08 * c.height)), rot: 8, scale: 0.05, passes: 3 },
        MID_BUDGET,
      ),
    );
  }
  if (phaseA.length === 0) return { best: null };
  phaseA.sort((a, b) => b.score - a.score);

  // Rotation re-sweep on the top few: escapes the 3-fold-symmetry local optima
  // the three-arrow ring produces.
  for (let i = 0; i < Math.min(ROTATION_SWEEP_CANDIDATES, phaseA.length); i++) {
    if (performance.now() > deadline) break;
    const c = phaseA[i];
    let bestRot = c.rotation;
    let bestScore = c.score;
    for (let rot = -45; rot <= 45; rot += 5) {
      const s = evalMid({ height: c.height, rotation: rot, cx: c.cx, cy: c.cy });
      if (s > bestScore + 1e-6) {
        bestScore = s;
        bestRot = rot;
      }
    }
    if (bestScore > c.score + 1e-6) {
      phaseA[i] = climb(
        { height: c.height, rotation: bestRot, cx: c.cx, cy: c.cy },
        evalMid,
        { pos: Math.max(2, Math.round(0.05 * c.height)), rot: 4, scale: 0.03, passes: 2 },
        40,
      );
    }
  }
  phaseA.sort((a, b) => b.score - a.score);

  // --- phase B: fine climb on the top candidates, with lettering evidence ---
  const fineBlur = getBlur(1);
  const evalFine = (p: Placement): number =>
    nccBilinear(fineBlur, w, h, buildTemplate(p.height, p.rotation, fineGridSize(p.height), tmplCache), p.cx, p.cy);

  let best: Hypothesis | null = null;
  for (let i = 0; i < Math.min(FINE_CANDIDATES, phaseA.length); i++) {
    if (i > 0 && performance.now() > deadline) break;
    const r = climb(
      { height: phaseA[i].height, rotation: phaseA[i].rotation, cx: phaseA[i].cx, cy: phaseA[i].cy },
      evalFine,
      { pos: 2, rot: 1.5, scale: 0.02, passes: 3 },
      FINE_BUDGET,
    );
    const tFine = buildTemplate(r.height, r.rotation, fineGridSize(r.height), tmplCache);
    const inner = nccBilinear(fineBlur, w, h, tFine, r.cx, r.cy, LETTERING_CORE_FRACTION * r.height);
    const hyp: Hypothesis = {
      height: r.height,
      rotation: r.rotation,
      cx: r.cx,
      cy: r.cy,
      full: r.score,
      inner,
      combined: 0.5 * (r.score + inner),
    };
    if (!best || hyp.combined > best.combined) best = hyp;
  }
  return { best };
}

function emptyDetection(reason: string): DepositMarkDetection {
  return {
    detected: false,
    confidence: 0,
    signals: { artworkMatch: 0, letteringMatch: 0 },
    reason,
  };
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Analyse one frame for the SG Return Deposit Mark.
 *
 * Pure computation, no DOM. Region coordinates in the returned detection are
 * in analysis-pixel coordinates; detector.ts maps them back to the source image.
 *
 * `threshold` overrides CONFIDENCE_THRESHOLD for calibration sweeps
 * (scripts/measure-deposit-mark.mjs); the app always uses the default.
 */
export function analyzeDepositMark(
  input: DepositMarkPixels,
  threshold: number = CONFIDENCE_THRESHOLD,
  options: AnalyzeOptions = {},
): DepositMarkDetection {
  const { data, width, height } = input;
  if (width < 8 || height < 8 || data.length < width * height * 4) {
    return emptyDetection("No deposit mark detected in the image.");
  }

  const budget = options.budgetMs ?? ANALYSIS_BUDGET_MS;
  const deadline = Number.isFinite(budget) ? performance.now() + budget : Infinity;

  const gray = new Float32Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    const idx = i * 4;
    gray[i] = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
  }

  const { best } = searchFrame(gray, width, height, deadline);

  if (!best) {
    return emptyDetection("No SG Return 10c mark found: no region matched the mark's artwork.");
  }

  const confidence = clamp01(best.combined);
  const detected = best.combined >= threshold;
  const markWidth = (best.height * ART_W) / ART_H;

  return {
    detected,
    confidence,
    signals: {
      artworkMatch: clamp01(best.full),
      letteringMatch: clamp01(best.inner),
    },
    region: {
      x: Math.round(best.cx - markWidth / 2),
      y: Math.round(best.cy - best.height / 2),
      width: Math.round(markWidth),
      height: Math.round(best.height),
    },
    reason: detected
      ? `Matched the SG Return 10c mark artwork (whole mark ${best.full.toFixed(2)}, lettering ${best.inner.toFixed(2)}; score ${best.combined.toFixed(2)} ≥ ${threshold.toFixed(2)}). Visual match only — not proof of deposit; the barcode is authoritative.`
      : `No SG Return 10c mark matched: best template score ${best.combined.toFixed(2)} (whole mark ${best.full.toFixed(2)}, lettering ${best.inner.toFixed(2)}) is below the ${threshold.toFixed(2)} threshold.`,
  };
}
