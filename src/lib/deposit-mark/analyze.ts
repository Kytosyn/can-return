import type { DepositMarkDetection } from "./types";
import { readMarkText } from "./mark-text.ts";

/**
 * Pure, DOM-free deposit-mark analysis over already-scaled RGBA pixels.
 *
 * Split out from detector.ts so it can be exercised in Node with synthetic
 * frames (scripts/bench-deposit-mark.mjs,
 * scripts/check-deposit-mark-negatives.mjs) without a browser.
 *
 * Honesty rule: `detected: true` requires the mark's OWN lettering ("10c" or
 * "SG Return") to be read inside a circular candidate region — see
 * mark-text.ts. The shape / contrast / edge-density signals below are
 * diagnostics only; they can never raise `detected` on their own. That is what
 * stops barcodes, brand roundels, checkerboards and noise from claiming a
 * deposit mark.
 *
 * Performance: the frame is expected to be <= MAX_ANALYSIS_DIM on its longest
 * side. Block scoring uses integral images (O(1) per block), circle sampling
 * uses precomputed per-radius offsets, and candidate lists are capped, so a
 * worst-case noisy frame stays well under the 250 ms per-pass budget.
 */

/** Longest side of the frame that should be analysed (downscaled before this). */
export const MAX_ANALYSIS_DIM = 256;

/**
 * Wall-clock budget for the circular/text candidate scan (ms). The typical
 * worst-case synthetic noise frame takes ~30-80 ms at MAX_ANALYSIS_DIM; this
 * cap stops the scan early if the device is slow so one pass cannot exceed
 * ~250 ms.
 */
export const ANALYSIS_BUDGET_MS = 140;

/**
 * Wall-clock budget (ms from the start of the pass) shared by the candidate
 * scan and the mark-text verification. Measured by bench:deposit.
 */
export const TOTAL_BUDGET_MS = 210;

/** Cap on candidates kept per pass so NMS never goes quadratic on noise. */
const MAX_CANDIDATES = 24;

/** Best candidates kept per radius bucket before cross-scale NMS. */
const PER_RADIUS_CANDIDATES = 2;

/** Circular candidates handed to the mark-text verification (ranked). */
const MAX_VERIFY_CANDIDATES = 10;

/** Skip scoring circles whose bounding box has almost no edges (flat frames). */
const MIN_BOX_AVG_EDGE = 8;

export interface DepositMarkPixels {
  /** RGBA bytes (length = width * height * 4). */
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

/**
 * Analyse one frame for the BCRS Deposit Mark (circular "10c SG Return" logo).
 *
 * Pure computation, no DOM. Region coordinates in the returned detection are
 * in analysis-pixel coordinates; detector.ts maps them back to the source image.
 */
export function analyzeDepositMark(input: DepositMarkPixels): DepositMarkDetection {
  const { data, width, height } = input;

  const none: DepositMarkDetection = {
    detected: false,
    confidence: 0,
    signals: {
      circularShape: 0,
      textPattern: 0,
      colorContrast: 0,
      proximity: 0,
    },
    status: "unverified",
    reason: "No deposit mark text read in the image.",
  };

  if (width < 8 || height < 8 || data.length < width * height * 4) {
    return none;
  }

  const started = performance.now();

  // Convert to grayscale
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    const idx = i * 4;
    gray[i] = (0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]) | 0;
  }

  // --- Signal 1: Edge detection (Sobel) ---
  const edges = sobelEdgeDetect(gray, width, height);

  // Wall-clock budgets (worst-case noisy frames): candidate scan first, then
  // the mark-text verification shares the rest of the pass.
  const deadline = started + ANALYSIS_BUDGET_MS;
  const verifyDeadline = started + TOTAL_BUDGET_MS;

  // Integral images make block/circle pre-filter sums O(1)
  const iw = width + 1;
  const edgeIntegral = buildIntegral(edges, width, height);
  const darkIntegral = buildIntegral(
    maskFrom(gray, (v) => v < 128),
    width,
    height,
  );
  const transitionIntegral = buildIntegral(
    horizontalTransitions(gray, width, height),
    width,
    height,
  );

  // --- Signal 2: Find high-contrast circular regions (candidates) ---
  const circularRegions = findCircularRegions(
    gray,
    edges,
    width,
    height,
    edgeIntegral,
    iw,
    deadline,
  );

  // --- Signal 3: Text-like block patterns (density only — NOT reading text) ---
  const textRegions = findTextPatterns(
    width,
    height,
    edgeIntegral,
    darkIntegral,
    transitionIntegral,
    iw,
    deadline,
  );

  // --- Signal 4: Verify the mark's OWN lettering inside each candidate ---
  //
  // Honesty rule: shape, contrast and text-like density are diagnostics and
  // can never set `detected`. Only readMarkText() reading "10c" and/or
  // "SG Return" inside a circular candidate raises `detected` (mark-text.ts).
  if (circularRegions.length === 0) {
    return {
      ...none,
      signals: {
        circularShape: 0,
        textPattern: textRegions.length > 0 ? textRegions[0].score : 0,
        colorContrast: 0,
        proximity: 0,
      },
    };
  }

  let bestCandidate = circularRegions[0];
  let bestDiagnostic = -1;
  let bestTextScore = 0;

  for (const circle of circularRegions) {
    const textScore = findTextNearRegion(textRegions, circle);
    const proximityScore =
      circle.score > 0 && textScore > 0
        ? Math.min(circle.score, textScore)
        : 0;
    const diagnostic =
      circle.score * 0.35 +
      textScore * 0.35 +
      circle.contrast * 0.2 +
      proximityScore * 0.1;

    if (diagnostic > bestDiagnostic) {
      bestDiagnostic = diagnostic;
      bestCandidate = circle;
      bestTextScore = textScore;
    }

    const read = readMarkText(
      gray,
      width,
      height,
      { x: circle.x, y: circle.y, radius: circle.radius },
      verifyDeadline,
    );

    if (read.verified) {
      return {
        detected: true,
        confidence: read.score,
        signals: {
          circularShape: circle.score,
          textPattern: textScore,
          colorContrast: circle.contrast,
          proximity: proximityScore,
        },
        status: "verified",
        textRead: read.tokens,
        region: read.region ?? {
          x: Math.round(circle.x - circle.radius),
          y: Math.round(circle.y - circle.radius),
          width: Math.round(circle.radius * 2),
          height: Math.round(circle.radius * 2),
        },
        reason:
          `Deposit Mark text read (${read.tokens.join(", ")}) inside a circular region of this photo. ` +
          "Still not proof the deposit was paid — scan the barcode for a BCRS eligibility check.",
      };
    }
  }

  // Nothing verified: the strongest shape/text-like candidate is reported as
  // diagnostics only, never as a detection and never as a bare percentage.
  const unresolvedProximity =
    bestCandidate.score > 0 && bestTextScore > 0
      ? Math.min(bestCandidate.score, bestTextScore)
      : 0;
  return {
    detected: false,
    confidence: 0,
    signals: {
      circularShape: bestCandidate.score,
      textPattern: bestTextScore,
      colorContrast: bestCandidate.contrast,
      proximity: unresolvedProximity,
    },
    status: "unverified",
    reason:
      "No deposit mark text read. Saw a circular/text-like pattern, but could not read the mark's " +
      "\"10c\" / \"SG Return\" lettering — shape and contrast alone never count as a detection. " +
      "Try a closer, straight-on photo of the circular mark.",
  };
}

// --- Internal helpers ---

interface Region {
  x: number;
  y: number;
  radius: number;
  score: number;
  contrast: number;
}

interface TextRegion {
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
}

/** Summed-area table, (w+1) x (h+1) layout, Float64 for exactness. */
function buildIntegral(values: Float32Array | Uint8Array, w: number, h: number): Float64Array {
  const iw = w + 1;
  const out = new Float64Array(iw * (h + 1));
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    const rowBase = y * w;
    const prevRow = y * iw;
    const curRow = (y + 1) * iw;
    for (let x = 0; x < w; x++) {
      rowSum += values[rowBase + x];
      out[curRow + x + 1] = out[prevRow + x + 1] + rowSum;
    }
  }
  return out;
}

/** Half-open rectangle sum [x0,x1) x [y0,y1). */
function rectSum(
  integral: Float64Array,
  iw: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  return (
    integral[y1 * iw + x1] -
    integral[y0 * iw + x1] -
    integral[y1 * iw + x0] +
    integral[y0 * iw + x0]
  );
}

function maskFrom(gray: Uint8Array, pred: (v: number) => boolean): Uint8Array {
  const out = new Uint8Array(gray.length);
  for (let i = 0; i < gray.length; i++) out[i] = pred(gray[i]) ? 1 : 0;
  return out;
}

/** 1 where a pixel's dark/light state differs from the pixel on its left. */
function horizontalTransitions(gray: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const base = y * w;
    let prevDark = gray[base] < 128;
    for (let x = 1; x < w; x++) {
      const isDark = gray[base + x] < 128;
      if (isDark !== prevDark) out[base + x] = 1;
      prevDark = isDark;
    }
  }
  return out;
}

/**
 * Sobel edge detection — returns edge magnitude array.
 */
function sobelEdgeDetect(gray: Uint8Array, w: number, h: number): Float32Array {
  const edges = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    const y0 = (y - 1) * w;
    const y1 = y * w;
    const y2 = (y + 1) * w;
    for (let x = 1; x < w - 1; x++) {
      const gx =
        -gray[y0 + x - 1] + gray[y0 + x + 1] +
        -2 * gray[y1 + x - 1] + 2 * gray[y1 + x + 1] +
        -gray[y2 + x - 1] + gray[y2 + x + 1];
      const gy =
        -gray[y0 + x - 1] - 2 * gray[y0 + x] - gray[y0 + x + 1] +
        gray[y2 + x - 1] + 2 * gray[y2 + x] + gray[y2 + x + 1];
      edges[y1 + x] = Math.sqrt(gx * gx + gy * gy);
    }
  }
  return edges;
}

/** Precomputed circle sample offsets for a radius: flat [dx,dy,...] arrays. */
function circleOffsets(radius: number): Int16Array {
  const step = Math.max(1, Math.round(radius / 5));
  const pts: number[] = [];
  const r2 = radius * radius;
  for (let dy = -radius; dy <= radius; dy += step) {
    for (let dx = -radius; dx <= radius; dx += step) {
      if (dx * dx + dy * dy <= r2) {
        pts.push(dx, dy);
      }
    }
  }
  return Int16Array.from(pts);
}

/**
 * Keep only the best `cap` items without sorting in the hot loop: once full,
 * replace the current weakest candidate if the new one scores higher. Avoids
 * both quadratic NMS blow-up and repeated sorting on noise.
 */
function offerTop<T extends { score: number }>(list: T[], item: T, cap: number): void {
  if (list.length < cap) {
    list.push(item);
    return;
  }
  let minIdx = 0;
  for (let i = 1; i < list.length; i++) {
    if (list[i].score < list[minIdx].score) minIdx = i;
  }
  if (item.score > list[minIdx].score) list[minIdx] = item;
}

/** Best MAX_CANDIDATES text-like blocks. */
function offerCandidate<T extends { score: number }>(list: T[], item: T): void {
  offerTop(list, item, MAX_CANDIDATES);
}

/**
 * Find regions that look like the circular deposit mark.
 *
 * Uses a sliding window over multiple radii with a cheap integral-image
 * pre-filter, then scores the circular mask with precomputed offsets.
 *
 * Multi-scale pooling: keeping only the global top-N by score buried every
 * larger circle under 5px speckles on text edges (a 5px "circle" always scores
 * 1.0 on a hard edge), so candidates are pooled per radius first, deduplicated
 * largest-first, and then ranked by score scaled with radius. The shape score
 * is only a candidate ranking — mark-text.ts decides whether the mark's own
 * lettering is actually readable in a candidate.
 */
function findCircularRegions(
  gray: Uint8Array,
  edges: Float32Array,
  w: number,
  h: number,
  edgeIntegral: Float64Array,
  iw: number,
  deadline: number,
): Region[] {
  const byRadius = new Map<number, Region[]>();
  const minRadius = Math.max(2, Math.round(Math.min(w, h) * 0.02));
  const maxRadius = Math.round(Math.min(w, h) * 0.15);

  let outOfTime = false;
  for (let radius = minRadius; radius <= maxRadius && !outOfTime; radius += 2) {
    const offsets = circleOffsets(radius);
    const step = Math.max(2, Math.round(radius * 0.5));
    const boxArea = (radius * 2) * (radius * 2);
    const bucket: Region[] = [];

    let rowIdx = 0;
    for (let y = radius; y < h - radius; y += step) {
      if ((rowIdx++ & 7) === 0 && performance.now() > deadline) {
        outOfTime = true;
        break;
      }
      for (let x = radius; x < w - radius; x += step) {
        // Cheap pre-filter: average edge magnitude in the bounding box
        const boxEdges = rectSum(
          edgeIntegral,
          iw,
          x - radius,
          y - radius,
          x + radius,
          y + radius,
        );
        if (boxEdges / boxArea < MIN_BOX_AVG_EDGE) continue;

        const scored = scoreCircularRegion(gray, edges, w, h, x, y, radius, offsets);
        if (scored && scored.score > 0.25) {
          offerTop(bucket, scored, PER_RADIUS_CANDIDATES);
        }
      }
    }
    if (bucket.length > 0) byRadius.set(radius, bucket);
  }

  const pool: Region[] = [];
  for (const bucket of byRadius.values()) pool.push(...bucket);
  if (pool.length === 0) return [];

  // Larger circles first so a tiny high-contrast speckle cannot suppress the
  // logo it sits inside during non-maximum suppression.
  pool.sort((a, b) => b.radius - a.radius || b.score - a.score);
  const kept = nmsKeepOrder(pool, 0.3);

  // Verification priority: strong circular score, weighted up with radius so
  // a candidate big enough to hold the mark's lettering is tried first.
  const maxR = Math.max(...kept.map((r) => r.radius));
  const rank = (r: Region) => r.score * (0.5 + (0.5 * r.radius) / maxR);
  kept.sort((a, b) => rank(b) - rank(a));
  return kept.slice(0, MAX_VERIFY_CANDIDATES);
}

/**
 * Score how much a circular region matches the deposit mark characteristics.
 * Single pass over the precomputed circular sample offsets.
 */
function scoreCircularRegion(
  gray: Uint8Array,
  edges: Float32Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  radius: number,
  offsets: Int16Array,
): Region | null {
  let edgeSum = 0;
  let darkPixels = 0;
  let lightPixels = 0;
  let totalPixels = 0;

  for (let k = 0; k < offsets.length; k += 2) {
    const px = cx + offsets[k];
    const py = cy + offsets[k + 1];
    if (px < 0 || px >= w || py < 0 || py >= h) continue;
    const idx = py * w + px;
    edgeSum += edges[idx];
    totalPixels++;
    const brightness = gray[idx];
    if (brightness < 100) darkPixels++;
    else if (brightness > 200) lightPixels++;
  }

  if (totalPixels === 0) return null;

  const avgEdge = edgeSum / totalPixels;
  const darkRatio = darkPixels / totalPixels;
  const lightRatio = lightPixels / totalPixels;
  const contrastRatio = darkRatio + lightRatio; // High when bimodal

  // Deposit mark characteristics:
  // - Moderate edge density (text inside circle)
  // - High contrast (dark on light)
  // - Mix of dark and light pixels
  const edgeScore = Math.min(1, avgEdge / 80);
  const contrastScore = Math.min(1, contrastRatio * 1.2);
  const bimodalScore = Math.min(1, darkRatio * lightRatio * 8);

  const score = edgeScore * 0.3 + contrastScore * 0.4 + bimodalScore * 0.3;
  // Same mapping as the original scoreContrast(): bimodal mix scaled 1.5x
  const contrast = Math.min(1, contrastRatio * 1.5);

  return { x: cx, y: cy, radius, score, contrast };
}

/**
 * Find blocks that look like text (dense edges, dark/light transitions).
 * Block scores are computed in O(1) via integral images.
 */
function findTextPatterns(
  w: number,
  h: number,
  edgeIntegral: Float64Array,
  darkIntegral: Float64Array,
  transitionIntegral: Float64Array,
  iw: number,
  deadline: number,
): TextRegion[] {
  const regions: TextRegion[] = [];
  const blockW = Math.max(4, Math.round(w * 0.06)); // ~6% of width
  const blockH = Math.max(3, Math.round(h * 0.03)); // ~3% of height
  const stepX = Math.max(1, Math.round(blockW * 0.5));
  const stepY = Math.max(1, Math.round(blockH * 0.5));
  const area = blockW * blockH;

  let outOfTime = false;
  let rowIdx = 0;
  for (let y = 0; y < h - blockH && !outOfTime; y += stepY) {
    if ((rowIdx++ & 15) === 0 && performance.now() > deadline) {
      outOfTime = true;
      break;
    }
    for (let x = 0; x < w - blockW; x += stepX) {
      const x1 = x + blockW;
      const y1 = y + blockH;
      const avgEdge = rectSum(edgeIntegral, iw, x, y, x1, y1) / area;
      const darkRatio = rectSum(darkIntegral, iw, x, y, x1, y1) / area;
      const transitionDensity = rectSum(transitionIntegral, iw, x, y, x1, y1) / area;

      const edgeScore = Math.min(1, avgEdge / 60);
      const darkScore = darkRatio > 0.1 && darkRatio < 0.6 ? 1 : 0.3;
      const transScore = Math.min(1, transitionDensity * 4);
      const score = edgeScore * 0.4 + darkScore * 0.2 + transScore * 0.4;

      if (score > 0.3) {
        offerCandidate(regions, { x, y, width: blockW, height: blockH, score });
      }
    }
  }

  regions.sort((a, b) => b.score - a.score);
  return nmsText(regions.slice(0, MAX_CANDIDATES), 0.3).slice(0, 10);
}

/**
 * Find text regions near a circular region (proximity check).
 */
function findTextNearRegion(
  textRegions: TextRegion[],
  circle: Region,
): number {
  let bestScore = 0;
  const searchRadius = circle.radius * 2.5; // Text should be within ~2.5x radius

  for (const text of textRegions) {
    const textCenterX = text.x + text.width / 2;
    const textCenterY = text.y + text.height / 2;
    const dist = Math.sqrt(
      (textCenterX - circle.x) ** 2 + (textCenterY - circle.y) ** 2,
    );

    if (dist < searchRadius) {
      // Closer text = higher score
      const proximityFactor = 1 - dist / searchRadius;
      const score = text.score * proximityFactor;
      bestScore = Math.max(bestScore, score);
    }
  }

  return bestScore;
}

/**
 * Non-maximum suppression for circular regions, preserving the caller's order
 * (candidates arrive largest-first so a tiny speckle cannot suppress a logo).
 */
function nmsKeepOrder(regions: Region[], iouThreshold: number): Region[] {
  const kept: Region[] = [];

  for (const r of regions) {
    let overlap = false;
    for (const k of kept) {
      const dist = Math.sqrt((r.x - k.x) ** 2 + (r.y - k.y) ** 2);
      if (dist < (r.radius + k.radius) * iouThreshold) {
        overlap = true;
        break;
      }
    }
    if (!overlap) kept.push(r);
  }

  return kept;
}

/**
 * Non-maximum suppression for text regions.
 */
function nmsText(regions: TextRegion[], iouThreshold: number): TextRegion[] {
  regions.sort((a, b) => b.score - a.score);
  const kept: TextRegion[] = [];

  for (const r of regions) {
    let overlap = false;
    for (const k of kept) {
      const overlapX =
        Math.min(r.x + r.width, k.x + k.width) - Math.max(r.x, k.x);
      const overlapY =
        Math.min(r.y + r.height, k.y + k.height) - Math.max(r.y, k.y);
      if (overlapX > 0 && overlapY > 0) {
        const overlapArea = overlapX * overlapY;
        const unionArea =
          r.width * r.height + k.width * k.height - overlapArea;
        if (overlapArea / unionArea > iouThreshold) {
          overlap = true;
          break;
        }
      }
    }
    if (!overlap) kept.push(r);
  }

  return kept;
}
