import type { DepositMarkDetection } from "./types";
import { analyzeDepositMark, MAX_ANALYSIS_DIM } from "./analyze";

/**
 * Detect the BCRS Deposit Mark in an image.
 *
 * The mark is a circular logo with "10c SG Return" text, ~11mm diameter,
 * black on white recommended. Detection is a canvas-based pipeline:
 *   1. Edge density (text/graphics regions)      — candidate hints only
 *   2. Color contrast (dark on light)            — candidate hints only
 *   3. Circular shape detection                  — candidate regions
 *   4. Text-like block detection (density)       — diagnostic only
 *   5. Mark-text template match ("10c"/"SG Return") — the ONLY thing that can
 *      set detected: true (see mark-text.ts)
 *
 * It is NOT proof of deposit. The frame is downscaled to MAX_ANALYSIS_DIM
 * (256 px longest side) and the pass has a hard wall-clock ceiling
 * (TOTAL_BUDGET_MS) so it stays under ~250 ms on a mid-range phone; the caller
 * must also enforce a single pass in flight (see UnifiedScanner).
 *
 * All processing runs client-side on a canvas — no data leaves the device.
 */
export function detectDepositMark(
  image: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement,
): DepositMarkDetection {
  const srcW =
    image instanceof HTMLVideoElement ? image.videoWidth : image.width;
  const srcH =
    image instanceof HTMLVideoElement ? image.videoHeight : image.height;

  if (!srcW || !srcH) {
    return {
      detected: false,
      confidence: 0,
      signals: { circularShape: 0, textPattern: 0, colorContrast: 0, proximity: 0 },
      status: "unverified",
      reason: "No deposit mark text read in the image.",
    };
  }

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return {
      detected: false,
      confidence: 0,
      signals: { circularShape: 0, textPattern: 0, colorContrast: 0, proximity: 0 },
      status: "unverified",
      reason: "Canvas 2D context unavailable.",
    };
  }

  // Scale down for analysis (max MAX_ANALYSIS_DIM on longest side)
  const scale = Math.min(1, MAX_ANALYSIS_DIM / Math.max(srcW, srcH));
  canvas.width = Math.max(1, Math.round(srcW * scale));
  canvas.height = Math.max(1, Math.round(srcH * scale));
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);

  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const detection = analyzeDepositMark(imageData);

  // Map the region back to source-image coordinates
  if (detection.region) {
    detection.region = {
      x: Math.round(detection.region.x / scale),
      y: Math.round(detection.region.y / scale),
      width: Math.round(detection.region.width / scale),
      height: Math.round(detection.region.height / scale),
    };
  }

  return detection;
}
