/**
 * Deterministic media fixtures for the headless-browser suite.
 *
 * The live scanner reads a camera stream. In Chromium that stream is replaced
 * with a Y4M video file via `--use-file-for-fake-video-capture`, so these
 * helpers build the frames the tests feed it:
 *
 *  - the SG Return 10c mark fixtures (`fixtures/deposit-mark/…`, the same
 *    labelled frames the Vitest accuracy gate measures), and
 *  - EAN-13 barcode frames rendered here (no image assets needed).
 *
 * Frames are written to `e2e/.media/` (gitignored) by `global-setup.ts`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, "../..");
export const MEDIA_DIR = path.join(REPO_ROOT, "e2e", ".media");
const DEPOSIT_FIXTURES = path.join(REPO_ROOT, "fixtures", "deposit-mark");

/** public/bcrs-products.json row: 100PLUS Isotonic Bottle Drink - Active 500ml. */
export const ELIGIBLE_BARCODE = "8888200716103";
/** Valid EAN-13 (check digit computed) that is in no registry → stays uncertain. */
export const UNKNOWN_BARCODE = "4006381333931";
/** The eligible GTIN with the last digit changed: check digit is wrong. */
export const INVALID_CHECK_DIGIT_BARCODE = "8888200716104";

// --- EAN-13 rendering -------------------------------------------------------

const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const G = ["0100111", "0110011", "0011011", "0100001", "0011101", "0111001", "0000101", "0010001", "0001001", "0010111"];
const R = ["1110010", "1100110", "1101100", "1000010", "1011100", "1001110", "1010000", "1000100", "1001000", "1110100"];
const PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

/** 95 modules of an EAN-13 barcode: start guard, 6 left digits, centre, 6 right digits, end guard. */
export function ean13Modules(digits: string): string {
  if (!/^\d{13}$/.test(digits)) throw new Error(`EAN-13 needs 13 digits, got ${digits}`);
  const parity = PARITY[Number(digits[0])];
  let bits = "101";
  for (let i = 1; i <= 6; i++) {
    const d = Number(digits[i]);
    bits += parity[i - 1] === "L" ? L[d] : G[d];
  }
  bits += "01010";
  for (let i = 7; i <= 12; i++) bits += R[Number(digits[i])];
  bits += "101";
  return bits;
}

export function renderEan13Png(
  digits: string,
  { width = 448, height = 256, module = 3, barHeight = 128 } = {},
): Buffer {
  const bits = ean13Modules(digits);
  const png = new PNG({ width, height });
  png.data.fill(255);
  const x0 = Math.round((width - bits.length * module) / 2);
  const y0 = Math.round((height - barHeight) / 2);
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] !== "1") continue;
    for (let m = 0; m < module; m++) {
      const x = x0 + i * module + m;
      for (let y = y0; y < y0 + barHeight; y++) {
        const idx = (width * y + x) * 4;
        png.data[idx] = 0;
        png.data[idx + 1] = 0;
        png.data[idx + 2] = 0;
        png.data[idx + 3] = 255;
      }
    }
  }
  return PNG.sync.write(png);
}

// --- PNG → Y4M (I420) -------------------------------------------------------

/**
 * Convert a PNG to a single-frame-loop Y4M file Chromium's fake camera can
 * play. Uses BT.601 limited-range RGB→YUV420, the same conversion ffmpeg's
 * `-pix_fmt yuv420p` does, so no ffmpeg binary is needed in dev or CI.
 */
export function pngToY4m(pngBuffer: Buffer, frames = 2, fps = 5): Buffer {
  const png = PNG.sync.read(pngBuffer);
  const { width: w, height: h, data } = png;
  if (w % 2 !== 0 || h % 2 !== 0) throw new Error(`Y4M needs even dimensions, got ${w}x${h}`);

  const y = new Uint8Array(w * h);
  const cw = w / 2;
  const ch = h / 2;
  const u = new Uint8Array(cw * ch);
  const v = new Uint8Array(cw * ch);

  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const i = (py * w + px) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      y[py * w + px] = clamp(16 + (65.481 * r + 128.553 * g + 24.966 * b) / 255);
    }
  }
  for (let cy = 0; cy < ch; cy++) {
    for (let cx = 0; cx < cw; cx++) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const i = ((cy * 2 + dy) * w + (cx * 2 + dx)) * 4;
          r += data[i]; g += data[i + 1]; b += data[i + 2];
        }
      }
      r /= 4; g /= 4; b /= 4;
      const idx = cy * cw + cx;
      u[idx] = clamp(128 + (-37.797 * r - 74.203 * g + 112.0 * b) / 255);
      v[idx] = clamp(128 + (112.0 * r - 93.786 * g - 18.214 * b) / 255);
    }
  }

  const header = Buffer.from(`YUV4MPEG2 W${w} H${h} F${fps}:1 Ip A1:1 C420jpeg\n`, "ascii");
  const frame = Buffer.concat([Buffer.from("FRAME\n", "ascii"), y, u, v]);
  const parts: Buffer[] = [header];
  for (let f = 0; f < frames; f++) parts.push(frame);
  return Buffer.concat(parts);
}

function clamp(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

// --- Fixture set ------------------------------------------------------------

const MARK_POSITIVE = path.join(DEPOSIT_FIXTURES, "positives", "pos-real-green-190.png");
const MARK_NEGATIVE = path.join(DEPOSIT_FIXTURES, "negatives", "neg-barcode-01-ean-horizontal.png");

export const MEDIA = {
  /** A green bottle label carrying the SG Return 10c mark (calibrated positive). */
  markPositive: { file: "mark-positive.y4m", png: () => fs.readFileSync(MARK_POSITIVE) },
  /** A plain EAN-13 barcode label — the hardest negative from the mark set. */
  markNegative: { file: "mark-negative.y4m", png: () => fs.readFileSync(MARK_NEGATIVE) },
  /** EAN-13 of a product on the shipped starter registry → eligible. */
  scanEligible: { file: "scan-eligible.y4m", png: () => renderEan13Png(ELIGIBLE_BARCODE) },
  /** Valid EAN-13 that is not on the registry → uncertain. */
  scanUnknown: { file: "scan-unknown.y4m", png: () => renderEan13Png(UNKNOWN_BARCODE) },
} as const;

export type MediaName = keyof typeof MEDIA;

/** Write every camera fixture under e2e/.media/ and return the absolute paths. */
export function ensureMedia(): Record<MediaName, string> {
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
  const paths = {} as Record<MediaName, string>;
  for (const name of Object.keys(MEDIA) as MediaName[]) {
    const dest = path.join(MEDIA_DIR, MEDIA[name].file);
    fs.writeFileSync(dest, pngToY4m(MEDIA[name].png(), 2, 5));
    paths[name] = dest;
  }
  return paths;
}

/** Chromium flags that replace the camera with a Y4M file. */
export function fakeCameraArgs(mediaPath: string): string[] {
  return [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-video-capture=${mediaPath}`,
    "--autoplay-policy=no-user-gesture-required",
  ];
}
