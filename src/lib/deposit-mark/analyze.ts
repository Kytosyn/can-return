import type { DepositMarkDetection } from "./types";

/**
 * Pure, DOM-free deposit-mark analysis over already-scaled RGBA pixels.
 *
 * Split out from detector.ts so it can be measured/benchmarked in Node with
 * the labelled fixture set (scripts/measure-deposit-mark.mjs, fixtures/
 * deposit-mark) and synthetic frames (scripts/bench-deposit-mark.mjs).
 * Detection is still a heuristic; see CONFIDENCE_THRESHOLD and
 * docs/DEPOSIT-MARK-ACCURACY.md for the measured accuracy numbers.
 *
 * Performance: the frame is expected to be <= MAX_ANALYSIS_DIM on its longest
 * side. Block scoring uses integral images (O(1) per block), circle sampling
 * uses precomputed per-radius offsets, and candidate lists are capped, so a
 * worst-case noisy frame stays well under the 250 ms per-pass budget.
 */

/** Longest side of the frame that should be analysed (downscaled before this). */
export const MAX_ANALYSIS_DIM = 256;

/**
 * Hard wall-clock budget for the candidate scan (ms). The typical worst-case
 * synthetic noise frame takes ~30-80 ms at MAX_ANALYSIS_DIM; this cap stops
 * the scan early if the device is slow so one pass cannot exceed ~250 ms.
 */
export const ANALYSIS_BUDGET_MS = 180;

/**
 * Score threshold for `detected` (the score is the shape/contrast/text-density
 * heuristic below, not a calibrated probability).
 *
 * Calibrated 1 Jan 2027 against the labelled fixture set in
 * fixtures/deposit-mark (56 positives composited from the bcrs.sg mark
 * artwork, 52 negatives across 14 classes) with `npm run measure:deposit`;
 * the sweep table and provenance are in docs/DEPOSIT-MARK-ACCURACY.md.
 * Measured sweep 0.20-0.80: F1 peaks on a flat plateau at 0.20-0.40
 * (precision 0.533, recall 1.000, 49/52 negatives false-positive) and falls
 * above it (0.65 -> precision 0.570/recall 0.804; 0.70 -> recall 0.268).
 * 0.40 is kept because it is the strictest point on that plateau — NOT because
 * it is a good operating point: no threshold separates the SG Return mark from
 * barcodes, roundels, checkerboards, noise or the app's own UI. The decision
 * rule itself has to read the mark's own lettering (see t_217ba0fa / PR #7).
 */
export const CONFIDENCE_THRESHOLD = 0.4;

/** Cap on candidates kept per pass so NMS never goes quadratic on noise. */
const MAX_CANDIDATES = 24;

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
 *
 * `threshold` overrides CONFIDENCE_THRESHOLD for calibration sweeps
 * (scripts/measure-deposit-mark.mjs); the app always uses the default.
 */
export function analyzeDepositMark(
  input: DepositMarkPixels,
  threshold: number = CONFIDENCE_THRESHOLD,
): DepositMarkDetection {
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
    reason: "No deposit mark detected in the image.",
  };

  if (width < 8 || height < 8 || data.length < width * height * 4) {
    return none;
  }

  // Convert to grayscale
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    const idx = i * 4;
    gray[i] = (0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]) | 0;
  }

  // --- Signal 1: Edge detection (Sobel) ---
  const edges = sobelEdgeDetect(gray, width, height);

  // Wall-clock budget for the candidate scan (worst-case noisy frames)
  const deadline = performance.now() + ANALYSIS_BUDGET_MS;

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

  // --- Signal 2: Find high-contrast circular regions ---
  const circularRegions = findCircularRegions(
    gray,
    edges,
    width,
    height,
    edgeIntegral,
    iw,
    deadline,
  );

  // --- Signal 3: Text pattern detection ---
  const textRegions = findTextPatterns(
    width,
    height,
    edgeIntegral,
    darkIntegral,
    transitionIntegral,
    iw,
    deadline,
  );

  // --- Signal 4: Combine signals ---
  let bestDetection: DepositMarkDetection = none;

  for (const circle of circularRegions) {
    const textScore = findTextNearRegion(textRegions, circle);
    const proximityScore =
      circle.score > 0 && textScore > 0
        ? Math.min(circle.score, textScore)
        : 0;

    const overallConfidence =
      circle.score * 0.35 +
      textScore * 0.35 +
      circle.contrast * 0.2 +
      proximityScore * 0.1;

    if (overallConfidence > bestDetection.confidence) {
      const detected = overallConfidence > threshold;
      bestDetection = {
        detected,
        confidence: overallConfidence,
        signals: {
          circularShape: circle.score,
          textPattern: textScore,
          colorContrast: circle.contrast,
          proximity: proximityScore,
        },
        region: {
          x: Math.round(circle.x),
          y: Math.round(circle.y),
          width: Math.round(circle.radius * 2),
          height: Math.round(circle.radius * 2),
        },
        reason: detected
          ? `Possible mark-like pattern (${Math.round(overallConfidence * 100)}% heuristic score): circular shape with text-like density. Heuristic only — on our labelled test set it also flagged 49 of 52 images without the mark. Not proof of deposit.`
          : `No clear mark-like pattern found. Best heuristic score: ${Math.round(overallConfidence * 100)}%.`,
      };
    }
  }

  // If no circular region but strong text signal, still flag it as a suggestion
  if (!bestDetection.detected && textRegions.length > 0) {
    const bestText = textRegions[0];
    const fallbackConfidence = bestText.score * 0.7;
    if (fallbackConfidence > threshold) {
      bestDetection = {
        detected: true,
        confidence: fallbackConfidence,
        signals: {
          circularShape: 0,
          textPattern: bestText.score,
          colorContrast: 0.5,
          proximity: 0,
        },
        region: {
          x: Math.round(bestText.x),
          y: Math.round(bestText.y),
          width: Math.round(bestText.width),
          height: Math.round(bestText.height),
        },
        reason: `Possible mark-like text pattern (${Math.round(bestText.score * 100)}% heuristic score); circular shape not confirmed. Heuristic only — not proof of deposit.`,
      };
    }
  }

  return bestDetection;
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
 * Keep only the best MAX_CANDIDATES items without sorting in the hot loop:
 * once full, replace the current weakest candidate if the new one scores
 * higher. Avoids both quadratic NMS blow-up and repeated sorting on noise.
 */
function offerCandidate<T extends { score: number }>(list: T[], item: T): void {
  if (list.length < MAX_CANDIDATES) {
    list.push(item);
    return;
  }
  let minIdx = 0;
  for (let i = 1; i < list.length; i++) {
    if (list[i].score < list[minIdx].score) minIdx = i;
  }
  if (item.score > list[minIdx].score) list[minIdx] = item;
}

/**
 * Find regions that look like the circular deposit mark.
 * Uses a sliding window over multiple radii with a cheap integral-image
 * pre-filter, then scores the circular mask with precomputed offsets.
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
  const regions: Region[] = [];
  const minRadius = Math.max(2, Math.round(Math.min(w, h) * 0.02));
  const maxRadius = Math.round(Math.min(w, h) * 0.15);

  let outOfTime = false;
  for (let radius = minRadius; radius <= maxRadius && !outOfTime; radius += 2) {
    const offsets = circleOffsets(radius);
    const step = Math.max(2, Math.round(radius * 0.5));
    const boxArea = (radius * 2) * (radius * 2);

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
        if (scored && scored.score > 0.3) {
          offerCandidate(regions, scored);
        }
      }
    }
  }

  regions.sort((a, b) => b.score - a.score);
  return nms(regions.slice(0, MAX_CANDIDATES), 0.3).slice(0, 5);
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
 * Non-maximum suppression for circular regions.
 */
function nms(regions: Region[], iouThreshold: number): Region[] {
  regions.sort((a, b) => b.score - a.score);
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
