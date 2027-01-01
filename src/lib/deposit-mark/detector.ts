import type { DepositMarkDetection } from "./types";
import { analyzeDepositMark, MAX_ANALYSIS_DIM } from "./analyze";

/**
 * Detect the SG Return 10c Deposit Mark in an image.
 *
 * The mark is a circular logo of three chasing arrows around "10c / SG /
 * RETURN" lettering (~11 mm tall, dark ink on a light background). The
 * detector matches the frame against the mark's own artwork at multiple sizes
 * and rotations (analysis in analyze.ts): a coarse smoothed correlation
 * proposes placements, hill climbing refines them, and `detected` needs both a
 * whole-mark match and a match of the inner lettering core.
 *
 * It is NOT proof of deposit — see analyzeDepositMark() and
 * docs/DEPOSIT-MARK-ACCURACY.md for the measured precision/recall and
 * false-positive rate. The frame is downscaled to MAX_ANALYSIS_DIM (256 px
 * longest side) and the search has a hard ANALYSIS_BUDGET_MS ceiling so one
 * pass stays under ~250 ms on a mid-range phone; the caller must also enforce
 * a single pass in flight (see UnifiedScanner). Barcode eligibility is
 * computed separately and never uses this visual result.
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
      signals: { artworkMatch: 0, letteringMatch: 0 },
      reason: "No deposit mark detected in the image.",
    };
  }

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return {
      detected: false,
      confidence: 0,
      signals: { artworkMatch: 0, letteringMatch: 0 },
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
