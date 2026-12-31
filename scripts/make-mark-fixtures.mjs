// Deterministic fixture generator for the SG Return deposit-mark detector.
//
// Renders the labelled PNG set under fixtures/deposit-mark/ that
// scripts/measure-deposit-mark.mjs scores (precision / recall / FP sweep).
//
// ---------------------------------------------------------------------------
// SOURCE ARTWORK — PROVENANCE AND ATTRIBUTION
// ---------------------------------------------------------------------------
// All source artwork lives in fixtures/deposit-mark/source/ and is copied
// verbatim from the sources below (downloaded once, 2026-12-31 SGT):
//
//   source/sg-return-mark.png
//     URL: https://directus.bcrs.sg/assets/5a3848ec-aa85-4d81-b14a-36307a13d7d6
//     Page: https://bcrs.sg/p/retailers (section "What must appear on
//           regulated products" -> "A deposit mark")
//     What: the official SG Return 10-cent deposit mark as published on the
//           BCRS website: three clockwise arrows around "10c / SG / RETURN"
//           in BCRS dark green, 113x120 px RGBA.
//     Attribution: © BCRS Ltd. (Beverage Container Return Scheme, Singapore).
//     Note: the dedicated artwork bundle ("BCRS_Deposit_Mark_Files.zip",
//           https://bcrs.sg/resources/cb40bc90-9576-4c25-9800-6d41836f8eaa) is
//           behind an email-verification + reCAPTCHA form and was NOT
//           fetched; this public page asset is the official mark artwork used
//           here. The mark is BCRS Ltd. property — it is used only as a test
//           fixture for accuracy measurement, not redistributed as artwork.
//
//   source/return-right-fnb-badge.png
//     URL: https://directus.bcrs.sg/assets/e979e057-eca9-4907-81a0-804ddce50b9f
//     Page: https://bcrs.sg/p/fnb-operators
//     What: "Return Right" circular F&B sticker (navy badge, "Enjoy your
//           drink. We handle the return.") — a real, NON deposit-mark
//           circular logo used as a hard negative. © BCRS Ltd.
//
//   source/return-right-wordmark.png
//     URL: https://directus.bcrs.sg/assets/60e06a7e-7a25-4417-a337-ad5bea924509
//     Page: https://bcrs.sg/ (Return Right wordmark)
//     What: the "RETURN RIGHT" wordmark (black, arrows) — NOT the deposit
//           mark; used as a hard negative. © BCRS Ltd.
//
//   source/app-ui-scan.png
//     What: a real screenshot of this app's own Scan screen, captured
//           locally from the built app (commit 0aa8e6d, `npm run build`,
//           Chromium headless 390x844 viewport @2x, 780x1688). Used as the
//           "screenshot of the app's own UI" hard negative.
//
// Everything else is drawn procedurally below (no other assets, no network).
// All randomness is seeded, so re-running the script reproduces the exact
// fixture bytes.
//
// Usage: npm run fixtures:deposit
// Output: fixtures/deposit-mark/{positives,negatives}/*.png + manifest.json
// ---------------------------------------------------------------------------

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, "..");
const OUT_DIR = path.join(REPO, "fixtures", "deposit-mark");
const SRC_DIR = path.join(OUT_DIR, "source");
const MAX_DIM = 256; // mirrors MAX_ANALYSIS_DIM in src/lib/deposit-mark/analyze.ts

const SOURCES = {
  "sg-return-mark.png": {
    url: "https://directus.bcrs.sg/assets/5a3848ec-aa85-4d81-b14a-36307a13d7d6",
    page: "https://bcrs.sg/p/retailers",
    attribution:
      "© BCRS Ltd. (Beverage Container Return Scheme, Singapore) — official SG Return 10c deposit mark as published on bcrs.sg; used as a test fixture only.",
  },
  "return-right-fnb-badge.png": {
    url: "https://directus.bcrs.sg/assets/e979e057-eca9-4907-81a0-804ddce50b9f",
    page: "https://bcrs.sg/p/fnb-operators",
    attribution:
      "© BCRS Ltd. — Return Right circular F&B sticker (real circular logo, NOT the deposit mark); used as a hard negative.",
  },
  "return-right-wordmark.png": {
    url: "https://directus.bcrs.sg/assets/60e06a7e-7a25-4417-a337-ad5bea924509",
    page: "https://bcrs.sg/",
    attribution:
      "© BCRS Ltd. — Return Right wordmark (NOT the deposit mark); used as a hard negative.",
  },
  "app-ui-scan.png": {
    url: "local screenshot of the built app (commit 0aa8e6d, Chromium headless, 390x844 @2x)",
    page: "http://127.0.0.1:4173/ (local vite build of this repo)",
    attribution: "Own screenshot of the can-return Scan screen; used as a hard negative.",
  },
};

// ---------------------------------------------------------------------------
// Tiny deterministic image toolkit (RGBA, 0-255)
// ---------------------------------------------------------------------------

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function makeImage(w, h, rgb = [255, 255, 255]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = rgb[0];
    data[i * 4 + 1] = rgb[1];
    data[i * 4 + 2] = rgb[2];
    data[i * 4 + 3] = 255;
  }
  return { w, h, data };
}

function cloneImage(img) {
  return { w: img.w, h: img.h, data: new Uint8ClampedArray(img.data) };
}

function fillAll(img, r, g, b) {
  for (let i = 0; i < img.w * img.h; i++) {
    img.data[i * 4] = r;
    img.data[i * 4 + 1] = g;
    img.data[i * 4 + 2] = b;
    img.data[i * 4 + 3] = 255;
  }
}

/** Alpha-blend one pixel (source-over) onto `img`. Coordinates clipped. */
function blendPx(img, x, y, r, g, b, a = 1) {
  if (x < 0 || y < 0 || x >= img.w || y >= img.h || a <= 0) return;
  const i = (y * img.w + x) * 4;
  const da = img.data[i + 3] / 255;
  const outA = a + da * (1 - a);
  if (outA <= 0) return;
  const k = (da * (1 - a)) / outA;
  img.data[i] = Math.round(r * (a / outA) + img.data[i] * k);
  img.data[i + 1] = Math.round(g * (a / outA) + img.data[i + 1] * k);
  img.data[i + 2] = Math.round(b * (a / outA) + img.data[i + 2] * k);
  img.data[i + 3] = Math.round(outA * 255);
}

function fillRect(img, x0, y0, x1, y1, rgb, a = 1) {
  const ax = clamp(Math.round(x0), 0, img.w), bx = clamp(Math.round(x1), 0, img.w);
  const ay = clamp(Math.round(y0), 0, img.h), by = clamp(Math.round(y1), 0, img.h);
  for (let y = ay; y < by; y++) for (let x = ax; x < bx; x++) blendPx(img, x, y, rgb[0], rgb[1], rgb[2], a);
}

function fillDisc(img, cx, cy, radius, rgb, a = 1) {
  if (radius <= 0) return;
  const x0 = Math.max(0, Math.floor(cx - radius - 1));
  const x1 = Math.min(img.w - 1, Math.ceil(cx + radius + 1));
  const y0 = Math.max(0, Math.floor(cy - radius - 1));
  const y1 = Math.min(img.h - 1, Math.ceil(cy + radius + 1));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      const cov = clamp(radius - d + 0.5, 0, 1);
      if (cov > 0) blendPx(img, x, y, rgb[0], rgb[1], rgb[2], a * cov);
    }
  }
}

function strokeRing(img, cx, cy, rOuter, rInner, rgb, a = 1) {
  const x0 = Math.max(0, Math.floor(cx - rOuter - 1));
  const x1 = Math.min(img.w - 1, Math.ceil(cx + rOuter + 1));
  const y0 = Math.max(0, Math.floor(cy - rOuter - 1));
  const y1 = Math.min(img.h - 1, Math.ceil(cy + rOuter + 1));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      const cov = clamp(rOuter - d + 0.5, 0, 1) - clamp(rInner - d + 0.5, 0, 1);
      if (cov > 0) blendPx(img, x, y, rgb[0], rgb[1], rgb[2], a * cov);
    }
  }
}

/** Arc band: pixels whose polar angle lies in [a0, a1] (radians, clockwise from +x). */
function strokeArc(img, cx, cy, radius, thickness, a0, a1, rgb, a = 1) {
  const rIn = radius - thickness / 2, rOut = radius + thickness / 2;
  const x0 = Math.max(0, Math.floor(cx - rOut - 1));
  const x1 = Math.min(img.w - 1, Math.ceil(cx + rOut + 1));
  const y0 = Math.max(0, Math.floor(cy - rOut - 1));
  const y1 = Math.min(img.h - 1, Math.ceil(cy + rOut + 1));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
      const d = Math.hypot(dx, dy);
      const radial = clamp(rOut - d + 0.5, 0, 1) - clamp(rIn - d + 0.5, 0, 1);
      if (radial <= 0) continue;
      let ang = Math.atan2(dy, dx);
      if (ang < 0) ang += Math.PI * 2;
      const inside = a1 >= a0 ? ang >= a0 && ang <= a1 : ang >= a0 || ang <= a1;
      if (inside) blendPx(img, x, y, rgb[0], rgb[1], rgb[2], a * radial);
    }
  }
}

function drawPolygon(img, pts, rgb, a = 1) {
  let minY = Infinity, maxY = -Infinity;
  for (const p of pts) { minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); }
  minY = Math.max(0, Math.floor(minY)); maxY = Math.min(img.h - 1, Math.ceil(maxY));
  for (let y = minY; y <= maxY; y++) {
    const xs = [];
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
      if ((y1 <= y + 0.5 && y2 > y + 0.5) || (y2 <= y + 0.5 && y1 > y + 0.5)) {
        xs.push(x1 + ((y + 0.5 - y1) / (y2 - y1)) * (x2 - x1));
      }
    }
    xs.sort((a1, b1) => a1 - b1);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      for (let x = Math.floor(xs[i]); x < Math.ceil(xs[i + 1]); x++) {
        blendPx(img, x, y, rgb[0], rgb[1], rgb[2], a);
      }
    }
  }
}

// Minimal 5x7 digit/symbol font for price stickers, coins and barcodes.
const FONT = {
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  "3": ["11111", "00010", "00100", "00010", "00001", "10001", "01110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  $: ["00100", "01111", "10100", "01110", "00101", "11110", "00100"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
};

function drawGlyphs(img, text, x, y, scale, rgb, a = 1) {
  let cx = x;
  for (const ch of text) {
    const glyph = FONT[ch] ?? FONT[" "];
    for (let row = 0; row < 7; row++) {
      for (let col = 0; col < 5; col++) {
        if (glyph[row][col] === "1") {
          fillRect(img, cx + col * scale, y + row * scale, cx + (col + 1) * scale, y + (row + 1) * scale, rgb, a);
        }
      }
    }
    cx += 6 * scale;
  }
  return cx - x;
}

function glyphWidth(text, scale) {
  return text.length * 6 * scale - scale;
}

// ---- alpha-aware resampling / rotation / blur ----

function toPremultiplied(img) {
  const out = new Float32Array(img.w * img.h * 4);
  for (let i = 0; i < img.w * img.h; i++) {
    const a = img.data[i * 4 + 3] / 255;
    out[i * 4] = img.data[i * 4] * a;
    out[i * 4 + 1] = img.data[i * 4 + 1] * a;
    out[i * 4 + 2] = img.data[i * 4 + 2] * a;
    out[i * 4 + 3] = a * 255;
  }
  return out;
}

function fromPremultiplied(pm, w, h) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const a = pm[i * 4 + 3] / 255;
    if (a <= 0.001) continue;
    data[i * 4] = Math.round(pm[i * 4] / a);
    data[i * 4 + 1] = Math.round(pm[i * 4 + 1] / a);
    data[i * 4 + 2] = Math.round(pm[i * 4 + 2] / a);
    data[i * 4 + 3] = Math.round(a * 255);
  }
  return { w, h, data };
}

function resample(src, newW, newH) {
  if (newW === src.w && newH === src.h) return cloneImage(src);
  const pm = toPremultiplied(src);
  const out = new Float32Array(newW * newH * 4);
  const sx = src.w / newW, sy = src.h / newH;
  for (let y = 0; y < newH; y++) {
    const fy = clamp((y + 0.5) * sy - 0.5, 0, src.h - 1);
    const y0 = Math.floor(fy), y1 = Math.min(src.h - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < newW; x++) {
      const fx = clamp((x + 0.5) * sx - 0.5, 0, src.w - 1);
      const x0 = Math.floor(fx), x1 = Math.min(src.w - 1, x0 + 1), tx = fx - x0;
      for (let c = 0; c < 4; c++) {
        const p00 = pm[(y0 * src.w + x0) * 4 + c];
        const p10 = pm[(y0 * src.w + x1) * 4 + c];
        const p01 = pm[(y1 * src.w + x0) * 4 + c];
        const p11 = pm[(y1 * src.w + x1) * 4 + c];
        const top = p00 + (p10 - p00) * tx;
        const bot = p01 + (p11 - p01) * tx;
        out[(y * newW + x) * 4 + c] = top + (bot - top) * ty;
      }
    }
  }
  return fromPremultiplied(out, newW, newH);
}

function rotateLayer(src, deg) {
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const outW = Math.ceil(Math.abs(src.w * cos) + Math.abs(src.h * sin));
  const outH = Math.ceil(Math.abs(src.w * sin) + Math.abs(src.h * cos));
  const pm = toPremultiplied(src);
  const out = new Float32Array(outW * outH * 4);
  const scx = (src.w - 1) / 2, scy = (src.h - 1) / 2;
  const dcx = (outW - 1) / 2, dcy = (outH - 1) / 2;
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const dx = x - dcx, dy = y - dcy;
      const fx = dx * cos + dy * sin + scx;
      const fy = -dx * sin + dy * cos + scy;
      if (fx < -1 || fy < -1 || fx > src.w || fy > src.h) continue;
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      const tx = fx - x0, ty = fy - y0;
      for (let c = 0; c < 4; c++) {
        const get = (xx, yy) => (xx < 0 || yy < 0 || xx >= src.w || yy >= src.h ? 0 : pm[(yy * src.w + xx) * 4 + c]);
        const p00 = get(x0, y0), p10 = get(x0 + 1, y0), p01 = get(x0, y0 + 1), p11 = get(x0 + 1, y0 + 1);
        const top = p00 + (p10 - p00) * tx;
        const bot = p01 + (p11 - p01) * tx;
        out[(y * outW + x) * 4 + c] = top + (bot - top) * ty;
      }
    }
  }
  return fromPremultiplied(out, outW, outH);
}

function gaussianBlur(img, sigma) {
  if (sigma <= 0.05) return cloneImage(img);
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const kernel = [];
  let sum = 0;
  for (let k = -radius; k <= radius; k++) {
    const v = Math.exp(-(k * k) / (2 * sigma * sigma));
    kernel.push(v); sum += v;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;

  const pm = toPremultiplied(img);
  const tmp = new Float32Array(pm.length);
  // horizontal
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      let acc = [0, 0, 0, 0];
      for (let k = -radius; k <= radius; k++) {
        const xx = clamp(x + k, 0, img.w - 1);
        const wgt = kernel[k + radius];
        for (let c = 0; c < 4; c++) acc[c] += pm[(y * img.w + xx) * 4 + c] * wgt;
      }
      for (let c = 0; c < 4; c++) tmp[(y * img.w + x) * 4 + c] = acc[c];
    }
  }
  // vertical
  const out = new Float32Array(pm.length);
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      let acc = [0, 0, 0, 0];
      for (let k = -radius; k <= radius; k++) {
        const yy = clamp(y + k, 0, img.h - 1);
        const wgt = kernel[k + radius];
        for (let c = 0; c < 4; c++) acc[c] += tmp[(yy * img.w + x) * 4 + c] * wgt;
      }
      for (let c = 0; c < 4; c++) out[(y * img.w + x) * 4 + c] = acc[c];
    }
  }
  return fromPremultiplied(out, img.w, img.h);
}

/** Trim fully-transparent border so mark size is measured on visible pixels. */
function trimAlpha(img, threshold = 24) {
  let minX = img.w, minY = img.h, maxX = -1, maxY = -1;
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      if (img.data[(y * img.w + x) * 4 + 3] > threshold) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return img;
  const w = maxX - minX + 1, h = maxY - minY + 1;
  const out = makeImage(w, h, [0, 0, 0]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const si = ((y + minY) * img.w + (x + minX)) * 4;
      const di = (y * w + x) * 4;
      out.data[di] = img.data[si];
      out.data[di + 1] = img.data[si + 1];
      out.data[di + 2] = img.data[si + 2];
      out.data[di + 3] = img.data[si + 3];
    }
  }
  return out;
}

function addGrain(img, sigma, seed) {
  if (sigma <= 0) return;
  const rnd = mulberry32(seed);
  for (let i = 0; i < img.w * img.h; i++) {
    // approximate gaussian: sum of 3 uniforms, centred
    const n = ((rnd() + rnd() + rnd()) / 3 - 0.5) * 2 * Math.sqrt(3) * sigma;
    img.data[i * 4] = clamp(img.data[i * 4] + n, 0, 255);
    img.data[i * 4 + 1] = clamp(img.data[i * 4 + 1] + n, 0, 255);
    img.data[i * 4 + 2] = clamp(img.data[i * 4 + 2] + n, 0, 255);
  }
}

function compositeLayer(frame, layer, cx, cy, opacity = 1) {
  const x0 = Math.round(cx - layer.w / 2), y0 = Math.round(cy - layer.h / 2);
  for (let y = 0; y < layer.h; y++) {
    for (let x = 0; x < layer.w; x++) {
      const i = (y * layer.w + x) * 4;
      const a = (layer.data[i + 3] / 255) * opacity;
      if (a > 0.002) blendPx(frame, x0 + x, y0 + y, layer.data[i], layer.data[i + 1], layer.data[i + 2], a);
    }
  }
}

function loadSource(name) {
  const p = PNG.sync.read(fs.readFileSync(path.join(SRC_DIR, name)));
  // strip to RGBA Uint8ClampedArray (pngjs can hand us Uint8Array/Buffer)
  const data = new Uint8ClampedArray(p.data.buffer.slice(p.data.byteOffset, p.data.byteOffset + p.data.length));
  return { w: p.width, h: p.height, data };
}

function savePng(img, file) {
  const png = new PNG({ width: img.w, height: img.h });
  png.data = Buffer.from(img.data);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, PNG.sync.write(png));
}

// ---------------------------------------------------------------------------
// Procedural backgrounds (label-like) and hard-negative painters
// ---------------------------------------------------------------------------

const rndNorm = (rnd) => (rnd() + rnd() + rnd()) / 3 - 0.5; // roughly -0.5..0.5

function bgWhite(img) {
  fillAll(img, 249, 248, 244);
  addGrain(img, 2.2, 101);
}

function bgCream(img) {
  fillAll(img, 241, 235, 220);
  addGrain(img, 3.0, 202);
}

function bgPastelBlue(img) {
  fillAll(img, 208, 226, 240);
  addGrain(img, 2.4, 303);
}

function bgLightYellow(img) {
  fillAll(img, 246, 240, 200);
  // subtle brand band
  fillRect(img, 0, img.h * 0.14, img.w, img.h * 0.19, [214, 186, 70], 0.55);
  addGrain(img, 2.4, 404);
}

function bgPaleGreen(img) {
  fillAll(img, 214, 234, 211);
  addGrain(img, 2.4, 505);
}

function bgSilver(img) {
  // cylindrical aluminium shading: vertical bands + highlight
  for (let x = 0; x < img.w; x++) {
    const u = x / Math.max(1, img.w - 1);
    const shade = 0.5 + 0.5 * Math.sin((u - 0.18) * Math.PI * 1.6);
    const v = Math.round(176 + 62 * shade);
    for (let y = 0; y < img.h; y++) blendPx(img, x, y, v, v + 2, v + 4, 1);
  }
  addGrain(img, 3.2, 606);
}

function bgDarkSlate(img) {
  fillAll(img, 45, 50, 58);
  addGrain(img, 3.0, 707);
}

/** White label with brand-like text bars above/below and a vertical barcode at right. */
function bgLabelWithBars(img, seed = 808, blue = false) {
  fillAll(img, 250, 249, 246);
  const rnd = mulberry32(seed);
  addGrain(img, 2.0, seed + 1);
  const ink = blue ? [24, 70, 150] : [28, 28, 30];
  // brand text bars top
  for (let row = 0; row < 2; row++) {
    let x = Math.round(img.w * 0.08);
    const y = Math.round(img.h * 0.07) + row * Math.round(img.h * 0.055);
    const h = Math.max(3, Math.round(img.h * 0.032));
    while (x < img.w * 0.62) {
      const w = Math.round((0.03 + 0.05 * rnd()) * img.w);
      fillRect(img, x, y, x + w, y + h, ink, 0.85);
      x += w + Math.round(0.02 * img.w);
    }
  }
  // bottom text lines (small)
  for (let row = 0; row < 3; row++) {
    const y = Math.round(img.h * 0.72) + row * Math.round(img.h * 0.055);
    const h = Math.max(2, Math.round(img.h * 0.018));
    let x = Math.round(img.w * 0.08);
    while (x < img.w * 0.9) {
      const w = Math.round((0.04 + 0.12 * rnd()) * img.w);
      fillRect(img, x, y, x + w, y + h, ink, 0.6);
      x += w + Math.round(0.015 * img.w);
    }
  }
  // vertical barcode at right edge
  drawBarcode(img, {
    x: Math.round(img.w * 0.86), y: Math.round(img.h * 0.1),
    w: Math.round(img.w * 0.07), h: Math.round(img.h * 0.52),
    seed, vertical: true, digits: false,
  });
}

function paintBackground(name, img, seed = 42) {
  switch (name) {
    case "white": return bgWhite(img);
    case "cream": return bgCream(img);
    case "pastel-blue": return bgPastelBlue(img);
    case "light-yellow": return bgLightYellow(img);
    case "pale-green": return bgPaleGreen(img);
    case "silver": return bgSilver(img);
    case "dark-slate": return bgDarkSlate(img);
    case "label-bars": return bgLabelWithBars(img, seed, false);
    case "label-bars-blue": return bgLabelWithBars(img, seed, true);
    default: throw new Error(`unknown background ${name}`);
  }
}

/** EAN-13-like module pattern (95 modules, guard patterns fixed). */
function eanModules(seed) {
  const rnd = mulberry32(seed);
  const bits = new Array(95).fill(0);
  const setGuard = (start) => {
    const g = [1, 0, 1];
    for (let i = 0; i < 3; i++) bits[start + i] = g[i];
  };
  setGuard(0); setGuard(92);
  bits[45] = 0; bits[46] = 1; bits[47] = 0; bits[48] = 1; bits[49] = 0;
  for (let i = 3; i < 45; i++) bits[i] = rnd() < 0.5 ? 1 : 0;
  for (let i = 50; i < 92; i++) bits[i] = rnd() < 0.5 ? 1 : 0;
  return bits;
}

function drawBarcode(img, { x, y, w, h, seed = 1, vertical = false, digits = true, ink = [20, 20, 22] }) {
  const bits = eanModules(seed);
  const n = bits.length;
  if (!vertical) {
    const quiet = Math.round(w * 0.12);
    const barW = (w - 2 * quiet) / n;
    for (let i = 0; i < n; i++) {
      if (!bits[i]) continue;
      fillRect(img, x + quiet + i * barW, y, x + quiet + (i + 1) * barW, y + h, ink, 1);
    }
    if (digits) {
      const t = "95012345";
      const sc = Math.max(1, Math.floor(h / 26));
      drawGlyphs(img, t, x + quiet + 2 * barW, y + h + sc * 2, sc, ink, 1);
    }
  } else {
    const quiet = Math.round(h * 0.1);
    const barH = (h - 2 * quiet) / n;
    for (let i = 0; i < n; i++) {
      if (!bits[i]) continue;
      fillRect(img, x, y + quiet + i * barH, x + w, y + quiet + (i + 1) * barH, ink, 1);
    }
    if (digits) {
      const sc = Math.max(1, Math.floor(w / 26));
      drawGlyphs(img, "95012345", x + w + sc * 2, y + quiet + 2 * barH, sc, ink, 1);
    }
  }
}

function paintCoin(img, { cx, cy, r, base, rim, text }) {
  // metallic-ish radial shading
  const x0 = Math.floor(cx - r - 1), x1 = Math.ceil(cx + r + 1);
  const y0 = Math.floor(cy - r - 1), y1 = Math.ceil(cy + r + 1);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      const cov = clamp(r - d + 0.5, 0, 1);
      if (cov <= 0) continue;
      const light = 0.78 + 0.3 * ((x - (cx - r)) / (2 * r)) - 0.18 * Math.abs((y - cy) / r);
      blendPx(img, x, y, base[0] * light, base[1] * light, base[2] * light, cov);
    }
  }
  strokeRing(img, cx, cy, r * 0.93, r * 0.86, rim, 0.9);
  strokeRing(img, cx, cy, r * 1.0, r * 0.95, rim, 0.95);
  const sc = Math.max(2, Math.floor(r / 18));
  const tw = glyphWidth(text, sc), th = 7 * sc;
  drawGlyphs(img, text, Math.round(cx - tw / 2), Math.round(cy - th / 2), sc, rim, 0.95);
}

function paintStarburst(img, { cx, cy, r, fill, ink, text }) {
  const pts = [];
  const spikes = 16;
  for (let i = 0; i < spikes * 2; i++) {
    const ang = (i / (spikes * 2)) * Math.PI * 2;
    const rad = i % 2 === 0 ? r : r * 0.8;
    pts.push([cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad]);
  }
  drawPolygon(img, pts, fill, 1);
  const sc = Math.max(2, Math.floor(r / 14));
  const tw = glyphWidth(text, sc);
  drawGlyphs(img, text, Math.round(cx - tw / 2), Math.round(cy - 3.5 * sc), sc, ink, 0.95);
}

/** Three generic curved arrows forming a circular "recycle"-style logo (NOT the SG Return mark). */
function paintArrowRoundel(img, cx, cy, r, color) {
  strokeRing(img, cx, cy, r, r * 0.84, color, 1);
  for (let k = 0; k < 3; k++) {
    const a = (k * 2 * Math.PI) / 3 - Math.PI / 2;
    const tip = [cx + Math.cos(a + 0.55) * r, cy + Math.sin(a + 0.55) * r];
    const back = a - 0.55;
    const basePt = [cx + Math.cos(back) * r, cy + Math.sin(back) * r];
    const nx = Math.cos(a), ny = Math.sin(a);
    const px = -ny, py = nx;
    const head = 0.2 * r;
    drawPolygon(img, [
      [tip[0] + nx * head * 0.6, tip[1] + ny * head * 0.6],
      [basePt[0] + px * head, basePt[1] + py * head],
      [basePt[0] - px * head, basePt[1] - py * head],
    ], color, 1);
  }
}

/** Draw rows of text-like bars (simulated paragraphs/ingredients). */
function drawTextRows(img, x, y, w, rows, seed, color = [30, 30, 32]) {
  const rnd = mulberry32(seed);
  const lineH = Math.max(4, Math.round(img.h * 0.045));
  for (let r = 0; r < rows; r++) {
    let cx = x;
    const yy = y + r * lineH;
    const limit = r === rows - 1 ? x + w * (0.35 + 0.4 * rnd()) : x + w;
    while (cx < limit) {
      const bw = Math.max(3, Math.round((0.02 + 0.05 * rnd()) * img.w));
      fillRect(img, cx, yy, Math.min(cx + bw, limit), yy + Math.max(2, lineH * 0.45), color, 0.8);
      cx += bw + Math.max(1, Math.round(img.w * 0.012));
    }
  }
}

// ---------------------------------------------------------------------------
// Fixture assembly
// ---------------------------------------------------------------------------

const markSource = trimAlpha(loadSource("sg-return-mark.png"));

const FRAME_FITS = [
  [256, 144],
  [256, 192],
  [256, 256],
];

function frameFor(layer) {
  for (const [w, h] of FRAME_FITS) {
    if (layer.w <= w - 8 && layer.h <= h - 8) return [w, h];
  }
  return [256, 256];
}

function buildPositive(spec, idx) {
  const seed = 0x1000 + idx * 977;
  const rnd = mulberry32(seed);
  // 1. scale the official artwork so that its visible height = sizePx
  const w = Math.max(4, Math.round((spec.size * markSource.w) / markSource.h));
  let layer = resample(markSource, w, spec.size);
  // 2. rotate in-plane
  if (spec.rot) layer = rotateLayer(layer, spec.rot);
  // 3. choose a frame that fits the rotated layer on a 256-px longest side
  const [fw, fh] = frameFor(layer);
  // 4. paint the label-like background
  const frame = makeImage(fw, fh, [255, 255, 255]);
  paintBackground(spec.bg, frame, 0x2000 + idx);
  // 5. white backing disc for dark labels (like the mark printed on a white patch)
  const jxMax = Math.max(0, Math.floor((fw - layer.w) / 2) - 2);
  const jyMax = Math.max(0, Math.floor((fh - layer.h) / 2) - 2);
  const jx = Math.round((rnd() * 2 - 1) * spec.jitter * jxMax);
  const jy = Math.round((rnd() * 2 - 1) * spec.jitter * jyMax);
  const cx = fw / 2 + jx, cy = fh / 2 + jy;
  if (spec.bg === "dark-slate") {
    const backingR = Math.max(layer.w, layer.h) * 0.62;
    fillDisc(frame, cx, cy, backingR, [251, 250, 246], 1);
  }
  // 6. composite (opacity < 1 simulates reduced print contrast)
  compositeLayer(frame, layer, cx, cy, spec.contrast);
  // 7. camera-style gaussian blur over the whole frame
  let out = spec.blur ? gaussianBlur(frame, spec.blur) : frame;
  // 8. sensor grain
  addGrain(out, 1.8, seed + 5);
  return out;
}

/** Build the 56 positive specs (deterministic, covers sizes 40–200 px, ±30°, blur, contrast). */
function buildPositiveSpecs() {
  const specs = [];
  const add = (name, cls, o) => specs.push({ name, cls, jitter: 0.6, blur: 0, contrast: 1, rot: 0, ...o });

  // A. clean size sweep, upright (8): 40..200 px on white / cream
  const sizesA = [40, 56, 72, 90, 113, 140, 170, 200];
  sizesA.forEach((size, i) => {
    add(`pos-size-${String(size).padStart(3, "0")}-clean`, "size-sweep", {
      size, bg: i % 2 === 0 ? "white" : "cream", jitter: 0,
    });
  });

  // B. rotation sweep ±10..30° (24): 4 sizes × 6 angles, backgrounds and frames vary
  const rots = [-30, -20, -10, 10, 20, 30];
  const sizesB = [64, 84, 113, 130];
  const bgsB = ["white", "cream", "pastel-blue", "light-yellow", "pale-green", "label-bars"];
  rots.forEach((rot, ri) => {
    sizesB.forEach((size, si) => {
      add(`pos-rot-${String(rot).replace("-", "m")}-size-${String(size).padStart(3, "0")}` , "rotation-sweep", {
        size, rot, bg: bgsB[(ri + si) % bgsB.length], blur: 0.7, contrast: 0.9, jitter: 0.5,
      });
    });
  });

  // C. degradation: blur × reduced contrast (16)
  const blurs = [0.8, 1.6, 2.4, 3.2];
  const contrasts = [1.0, 0.85, 0.7, 0.55];
  const sizesC = [60, 80, 113, 150];
  const rotsC = [-20, -10, 10, 20];
  const bgsC = ["cream", "pastel-blue", "white", "pale-green", "light-yellow"];
  for (let i = 0; i < 16; i++) {
    const blur = blurs[i % 4], contrast = contrasts[Math.floor(i / 4)];
    const size = sizesC[i % 4], rot = rotsC[(i * 3) % 4];
    add(`pos-deg-b${blur}-c${contrast}-s${size}`.replace(/\./g, "p"), "degradation", {
      size, rot, blur, contrast, bg: bgsC[i % bgsC.length], jitter: 0.5,
    });
  }

  // D. realistic label clutter (8)
  add("pos-real-silver-can-78", "realistic", { size: 78, rot: 0, bg: "silver", blur: 0.5, jitter: 0.3 });
  add("pos-real-labelbars-84", "realistic", { size: 84, rot: -8, bg: "label-bars", blur: 0, jitter: 0.4 });
  add("pos-real-labelbars-60-blur", "realistic", { size: 60, rot: 15, bg: "label-bars-blue", blur: 1.0, jitter: 0.4 });
  add("pos-real-dark-100", "realistic", { size: 100, rot: 0, bg: "dark-slate", blur: 0, jitter: 0.3 });
  add("pos-real-dark-70-rot", "realistic", { size: 70, rot: 12, bg: "dark-slate", blur: 1.2, contrast: 0.9, jitter: 0.4 });
  add("pos-real-pastel-120-blur", "realistic", { size: 120, rot: -15, bg: "pastel-blue", blur: 1.8, contrast: 0.8, jitter: 0.3 });
  add("pos-real-yellow-48-rot", "realistic", { size: 48, rot: 25, bg: "light-yellow", blur: 0.8, jitter: 0.5 });
  add("pos-real-green-190", "realistic", { size: 190, rot: 3, bg: "pale-green", blur: 0, contrast: 0.85, jitter: 0.2 });

  return specs;
}

function buildNegatives() {
  const out = [];
  const add = (name, cls, img, meta = {}) => out.push({ name, cls, img, meta });

  // --- 1. barcodes (5) ---
  {
    let img = makeImage(256, 256, [252, 252, 252]);
    drawBarcode(img, { x: 28, y: 56, w: 200, h: 96, seed: 11, digits: true });
    add("neg-barcode-01-ean-horizontal", "barcode", img);
  }
  {
    let img = makeImage(256, 192, [252, 252, 252]);
    drawBarcode(img, { x: 40, y: 16, w: 96, h: 150, seed: 12, vertical: true, digits: true });
    add("neg-barcode-02-ean-vertical", "barcode", img);
  }
  {
    let img = makeImage(256, 256, [244, 238, 222]);
    addGrain(img, 3, 21);
    drawTextRows(img, 20, 22, 200, 2, 22);
    drawBarcode(img, { x: 30, y: 108, w: 190, h: 84, seed: 13, digits: true });
    add("neg-barcode-03-on-label", "barcode", img);
  }
  {
    let img = makeImage(256, 144, [252, 252, 252]);
    drawBarcode(img, { x: 10, y: 10, w: 236, h: 110, seed: 14, digits: false });
    add("neg-barcode-04-wide", "barcode", img);
  }
  {
    let img = makeImage(256, 256, [252, 252, 250]);
    drawBarcode(img, { x: 34, y: 60, w: 188, h: 70, seed: 15, digits: false });
    drawGlyphs(img, "8888 1234", 44, 150, 4, [20, 20, 22], 0.95);
    add("neg-barcode-05-big-digits", "barcode", img);
  }

  // --- 2. other circular logos / roundels (8) ---
  {
    let img = makeImage(256, 256);
    bgWhite(img);
    fillDisc(img, 128, 128, 62, [38, 54, 84], 1);
    add("neg-roundel-01-plain-disc", "roundel", img);
  }
  {
    let img = makeImage(256, 256);
    bgWhite(img);
    strokeRing(img, 128, 128, 64, 58, [30, 30, 34], 1);
    add("neg-roundel-02-thin-ring", "roundel", img);
  }
  {
    let img = makeImage(256, 256);
    bgCream(img);
    const cx = 128, cy = 128;
    fillDisc(img, cx, cy, 66, [196, 40, 40], 1);
    strokeRing(img, cx, cy, 66, 56, [250, 250, 250], 1);
    strokeRing(img, cx, cy, 44, 36, [250, 250, 250], 1);
    fillDisc(img, cx, cy, 20, [250, 250, 250], 1);
    fillDisc(img, cx, cy, 12, [196, 40, 40], 1);
    add("neg-roundel-03-target", "roundel", img);
  }
  {
    let img = makeImage(256, 192);
    bgPastelBlue(img);
    fillDisc(img, 128, 96, 60, [24, 76, 168], 1);
    drawTextRows(img, 84, 62, 88, 3, 31, [250, 250, 250]);
    add("neg-roundel-04-badge-bars", "roundel", img);
  }
  {
    let img = makeImage(256, 256);
    bgSilver(img);
    fillDisc(img, 128, 128, 64, [26, 30, 36], 1);
    strokeRing(img, 128, 128, 64, 58, [200, 200, 204], 1);
    drawTextRows(img, 86, 100, 84, 2, 32, [240, 240, 240]);
    add("neg-roundel-05-dark-with-bars", "roundel", img);
  }
  {
    // real Return Right circular F&B sticker from bcrs.sg (not the deposit mark)
    const badge = resample(loadSource("return-right-fnb-badge.png"), 176, 172);
    let img = makeImage(256, 256);
    bgWhite(img);
    compositeLayer(img, badge, 128, 128, 1);
    add("neg-roundel-06-fnb-sticker", "roundel", img, { source: "return-right-fnb-badge.png" });
  }
  {
    const badge = resample(loadSource("return-right-fnb-badge.png"), 150, 147);
    let img = makeImage(256, 192);
    bgSilver(img);
    compositeLayer(img, badge, 128, 96, 0.95);
    add("neg-roundel-07-fnb-sticker-silver", "roundel", img, { source: "return-right-fnb-badge.png" });
  }
  {
    let img = makeImage(256, 256);
    bgWhite(img);
    paintArrowRoundel(img, 128, 128, 64, [28, 110, 60]);
    add("neg-roundel-08-generic-arrow-logo", "roundel", img);
  }

  // --- 3. Return Right wordmark (not the deposit mark) (2) ---
  {
    const wm = resample(loadSource("return-right-wordmark.png"), 190, 79);
    let img = makeImage(256, 144);
    bgWhite(img);
    compositeLayer(img, wm, 128, 72, 1);
    add("neg-wordmark-01-white", "wordmark", img, { source: "return-right-wordmark.png" });
  }
  {
    const wm = resample(loadSource("return-right-wordmark.png"), 150, 62);
    let img = makeImage(256, 256);
    bgCream(img);
    compositeLayer(img, wm, 128, 108, 0.9);
    drawTextRows(img, 36, 186, 184, 3, 41);
    add("neg-wordmark-02-cream-label", "wordmark", img, { source: "return-right-wordmark.png" });
  }

  // --- 4. price stickers (4) ---
  {
    let img = makeImage(256, 256, [242, 240, 234]);
    addGrain(img, 2.5, 51);
    fillDisc(img, 128, 128, 66, [252, 252, 252], 1);
    strokeRing(img, 128, 128, 66, 60, [200, 24, 24], 1);
    const sc = 5;
    drawGlyphs(img, "$1.20", Math.round(128 - glyphWidth("$1.20", sc) / 2), 128 - 18, sc, [200, 24, 24], 0.95);
    add("neg-price-01-circle-120", "price-sticker", img);
  }
  {
    let img = makeImage(256, 192);
    bgSilver(img);
    fillDisc(img, 128, 96, 58, [250, 224, 60], 1);
    strokeRing(img, 128, 96, 58, 53, [40, 40, 40], 1);
    const sc = 4;
    drawGlyphs(img, "$2.50", Math.round(128 - glyphWidth("$2.50", sc) / 2), 96 - 14, sc, [30, 30, 30], 0.95);
    add("neg-price-02-circle-250", "price-sticker", img);
  }
  {
    let img = makeImage(256, 256);
    bgWhite(img);
    paintStarburst(img, { cx: 128, cy: 128, r: 70, fill: [232, 40, 40], ink: [255, 255, 255], text: "$1" });
    add("neg-price-03-starburst", "price-sticker", img);
  }
  {
    let img = makeImage(256, 144, [250, 250, 250]);
    fillRect(img, 0, 44, 256, 104, [246, 222, 70], 1);
    const sc = 4;
    drawGlyphs(img, "$1.90", 22, 66, sc, [30, 30, 30], 0.95);
    drawBarcode(img, { x: 150, y: 58, w: 84, h: 32, seed: 52, digits: false });
    add("neg-price-04-shelf-tag", "price-sticker", img);
  }

  // --- 5. coins (4) ---
  {
    let img = makeImage(256, 256);
    bgWhite(img);
    paintCoin(img, { cx: 128, cy: 128, r: 62, base: [196, 200, 206], rim: [110, 112, 118], text: "50" });
    add("neg-coin-01-50c", "coin", img);
  }
  {
    let img = makeImage(256, 192);
    bgCream(img);
    paintCoin(img, { cx: 128, cy: 96, r: 54, base: [198, 202, 208], rim: [96, 98, 104], text: "20" });
    add("neg-coin-02-20c", "coin", img);
  }
  {
    let img = makeImage(256, 256);
    bgWhite(img);
    paintCoin(img, { cx: 128, cy: 128, r: 44, base: [214, 186, 96], rim: [120, 96, 34], text: "10" });
    add("neg-coin-03-10c", "coin", img);
  }
  {
    const coin = makeImage(144, 144);
    bgWhite(coin);
    paintCoin(coin, { cx: 72, cy: 72, r: 64, base: [190, 194, 200], rim: [96, 98, 104], text: "1" });
    let img = makeImage(256, 256);
    bgDarkSlate(img);
    compositeLayer(img, coin, 128, 128, 1);
    add("neg-coin-04-dark-bg", "coin", img);
  }

  // --- 6. plain beverage labels with no mark (6) ---
  {
    let img = makeImage(256, 256);
    bgWhite(img);
    drawTextRows(img, 26, 40, 204, 4, 61);
    drawBarcode(img, { x: 60, y: 150, w: 136, h: 60, seed: 62, digits: true });
    add("neg-label-01-plain-white", "plain-label", img);
  }
  {
    let img = makeImage(256, 192);
    bgCream(img);
    drawTextRows(img, 24, 26, 208, 3, 63);
    drawTextRows(img, 24, 118, 150, 3, 64);
    add("neg-label-02-cream", "plain-label", img);
  }
  {
    let img = makeImage(256, 256);
    bgPastelBlue(img);
    fillRect(img, 0, 74, 256, 190, [24, 76, 168], 0.9);
    drawTextRows(img, 26, 96, 204, 3, 65, [250, 250, 250]);
    drawBarcode(img, { x: 36, y: 146, w: 184, h: 34, seed: 66, digits: false });
    add("neg-label-03-blue-band", "plain-label", img);
  }
  {
    let img = makeImage(256, 256);
    bgSilver(img);
    drawTextRows(img, 28, 46, 160, 3, 67);
    drawBarcode(img, { x: 150, y: 60, w: 58, h: 140, seed: 68, vertical: true, digits: false });
    add("neg-label-04-silver-can", "plain-label", img);
  }
  {
    let img = makeImage(256, 192);
    bgPaleGreen(img);
    fillRect(img, 0, 120, 256, 168, [34, 108, 62], 0.85);
    drawTextRows(img, 22, 26, 170, 3, 69);
    add("neg-label-05-green-band", "plain-label", img);
  }
  {
    let img = makeImage(256, 256);
    for (let x = 0; x < 256; x += 32) fillRect(img, x, 0, x + 16, 256, [232, 232, 226], 1);
    drawTextRows(img, 20, 60, 216, 5, 70);
    add("neg-label-06-striped-sleeve", "plain-label", img);
  }
  {
    // "photo" style: cylindrical bottle shading with label, no mark
    let img = makeImage(256, 256);
    for (let x = 0; x < 256; x++) {
      const u = x / 255;
      const shade = 0.55 + 0.45 * Math.abs(Math.sin(u * Math.PI));
      for (let y = 0; y < 256; y++) {
        const band = y > 90 && y < 180 ? (x > 40 && x < 216 ? 0.75 : 1) : 1;
        blendPx(img, x, y, 150 * shade * band + 60 * band, 165 * shade * band + 55 * band, 180 * shade * band + 45 * band, 1);
      }
    }
    drawTextRows(img, 58, 116, 140, 3, 71, [250, 250, 250]);
    addGrain(img, 4, 72);
    add("neg-label-07-bottle-photo", "plain-label", img);
  }

  // --- 7. screenshot of the app's own UI (4) ---
  {
    const shot = loadSource("app-ui-scan.png");
    // full screen scaled to 256 longest side (118x256)
    const scaledH = 256;
    const scaledW = Math.round((shot.w * scaledH) / shot.h);
    add("neg-appui-01-full", "app-ui", resample(shot, scaledW, scaledH), { source: "app-ui-scan.png" });
    // square crops (top / middle / bottom), resized to 256x256
    const crop = (y0) => {
      const side = shot.w; // 780
      const tmp = makeImage(side, side);
      for (let y = 0; y < side; y++)
        for (let x = 0; x < side; x++) {
          const si = ((y + y0) * shot.w + x) * 4;
          const di = (y * side + x) * 4;
          tmp.data[di] = shot.data[si];
          tmp.data[di + 1] = shot.data[si + 1];
          tmp.data[di + 2] = shot.data[si + 2];
          tmp.data[di + 3] = 255;
        }
      return resample(tmp, 256, 256);
    };
    add("neg-appui-02-top", "app-ui", crop(0), { source: "app-ui-scan.png" });
    add("neg-appui-03-middle", "app-ui", crop(Math.round((shot.h - shot.w) / 2)), { source: "app-ui-scan.png" });
    add("neg-appui-04-bottom", "app-ui", crop(shot.h - shot.w), { source: "app-ui-scan.png" });
  }

  // --- 8. text blocks (3) ---
  {
    let img = makeImage(256, 256);
    bgWhite(img);
    drawTextRows(img, 18, 26, 220, 10, 81);
    add("neg-text-01-block", "text-block", img);
  }
  {
    let img = makeImage(256, 192);
    bgCream(img);
    drawTextRows(img, 16, 24, 102, 8, 82);
    drawTextRows(img, 138, 24, 102, 8, 83);
    add("neg-text-02-columns", "text-block", img);
  }
  {
    let img = makeImage(256, 256);
    bgWhite(img);
    drawTextRows(img, 20, 20, 216, 2, 84);
    drawTextRows(img, 26, 76, 204, 8, 85);
    add("neg-text-03-dense", "text-block", img);
  }

  // --- 9. checkerboards (3) ---
  {
    let img = makeImage(256, 256);
    for (let y = 0; y < 256; y++)
      for (let x = 0; x < 256; x++)
        blendPx(img, x, y, ((x >> 2) + (y >> 2)) % 2 === 0 ? 245 : 15, ((x >> 2) + (y >> 2)) % 2 === 0 ? 245 : 15, ((x >> 2) + (y >> 2)) % 2 === 0 ? 245 : 15, 1);
    add("neg-checker-01-4px", "checker", img);
  }
  {
    let img = makeImage(256, 192);
    for (let y = 0; y < 192; y++)
      for (let x = 0; x < 256; x++)
        blendPx(img, x, y, ((x >> 3) + (y >> 3)) % 2 === 0 ? 250 : 10, ((x >> 3) + (y >> 3)) % 2 === 0 ? 250 : 10, ((x >> 3) + (y >> 3)) % 2 === 0 ? 250 : 10, 1);
    add("neg-checker-02-8px", "checker", img);
  }
  {
    let base = makeImage(256, 256);
    for (let y = 0; y < 256; y++)
      for (let x = 0; x < 256; x++)
        blendPx(base, x, y, ((x >> 2) + (y >> 2)) % 2 === 0 ? 235 : 30, ((x >> 2) + (y >> 2)) % 2 === 0 ? 235 : 30, ((x >> 2) + (y >> 2)) % 2 === 0 ? 235 : 30, 1);
    add("neg-checker-03-rotated", "checker", rotateLayer(base, 18));
  }

  // --- 10. bars (3) ---
  {
    let img = makeImage(256, 256);
    for (let y = 0; y < 256; y++)
      for (let x = 0; x < 256; x++)
        blendPx(img, x, y, x % 8 < 3 ? 20 : 245, x % 8 < 3 ? 20 : 245, x % 8 < 3 ? 20 : 245, 1);
    add("neg-bars-01-vertical", "bars", img);
  }
  {
    let img = makeImage(256, 192);
    for (let y = 0; y < 192; y++)
      for (let x = 0; x < 256; x++)
        blendPx(img, x, y, y % 7 < 3 ? 25 : 240, y % 7 < 3 ? 25 : 240, y % 7 < 3 ? 25 : 240, 1);
    add("neg-bars-02-horizontal", "bars", img);
  }
  {
    let img = makeImage(256, 256);
    for (let y = 0; y < 256; y++)
      for (let x = 0; x < 256; x++) {
        const v = (x % 9 < 3) || (y % 11 < 3) ? 30 : 240;
        blendPx(img, x, y, v, v, v, 1);
      }
    add("neg-bars-03-mixed", "bars", img);
  }

  // --- 11. noise / texture (4) ---
  {
    let img = makeImage(256, 144);
    const rnd = mulberry32(91);
    for (let i = 0; i < 256 * 144; i++) {
      const v = Math.floor(rnd() * 256);
      img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
    }
    add("neg-noise-01-white-noise", "noise", img);
  }
  {
    let img = makeImage(256, 192);
    const rnd = mulberry32(92);
    for (let y = 0; y < 192; y++)
      for (let x = 0; x < 256; x++) {
        const base = (x / 256) * 220 + (y / 192) * 20;
        const v = clamp(base + (rnd() - 0.5) * 120, 0, 255);
        blendPx(img, x, y, v, v, v, 1);
      }
    add("neg-noise-02-noisy-gradient", "noise", img);
  }
  {
    let img = makeImage(256, 256);
    const rnd = mulberry32(93);
    for (let y = 0; y < 256; y++)
      for (let x = 0; x < 256; x++) {
        const v = 228 + Math.round(Math.sin(x * 0.9) * 4 + Math.sin(y * 1.7) * 3 + (rnd() - 0.5) * 18);
        blendPx(img, x, y, v, v - 4, v - 14, 1);
      }
    add("neg-texture-01-paper", "texture", img);
  }
  {
    let img = makeImage(256, 256);
    const rnd = mulberry32(94);
    for (let y = 0; y < 256; y++)
      for (let x = 0; x < 256; x++) {
        const weave = ((x + y) % 6 < 2 ? 1 : 0) + ((x - y + 512) % 8 < 3 ? 1 : 0);
        const v = clamp(110 + weave * 55 + (rnd() - 0.5) * 24, 0, 255);
        blendPx(img, x, y, v, v, v + 4, 1);
      }
    add("neg-texture-02-fabric", "texture", img);
  }

  // --- 12. flat frames (3) ---
  add("neg-flat-01-white", "flat", makeImage(256, 192, [252, 252, 252]));
  add("neg-flat-02-black", "flat", makeImage(256, 192, [6, 6, 8]));
  add("neg-flat-03-grey", "flat", makeImage(256, 256, [128, 128, 128]));

  // --- 13. QR-like matrices (2) ---
  const drawQrLike = (img, x0, y0, modules, px, seed) => {
    const rnd = mulberry32(seed);
    for (let my = 0; my < modules; my++)
      for (let mx = 0; mx < modules; mx++) {
        const finder = (mx < 7 && my < 7) || (mx >= modules - 7 && my < 7) || (mx < 7 && my >= modules - 7);
        let on;
        if (finder) {
          const lx = mx < 7 ? mx : modules - 1 - mx;
          const ly = my < 7 ? my : modules - 1 - my;
          on = lx === 0 || ly === 0 || lx === 6 || ly === 6 || (lx >= 2 && lx <= 4 && ly >= 2 && ly <= 4);
        } else {
          on = rnd() < 0.48;
        }
        if (on) fillRect(img, x0 + mx * px, y0 + my * px, x0 + (mx + 1) * px, y0 + (my + 1) * px, [24, 24, 26], 1);
      }
  };
  {
    let img = makeImage(256, 256, [252, 252, 252]);
    drawQrLike(img, 62, 62, 25, 5, 111);
    add("neg-qr-01-matrix", "qr-like", img);
  }
  {
    let img = makeImage(256, 192, [244, 238, 222]);
    addGrain(img, 2.5, 112);
    drawQrLike(img, 36, 26, 25, 5, 113);
    drawTextRows(img, 36, 158, 180, 2, 114);
    add("neg-qr-02-on-label", "qr-like", img);
  }

  return out;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function main() {
  fs.rmSync(path.join(OUT_DIR, "positives"), { recursive: true, force: true });
  fs.rmSync(path.join(OUT_DIR, "negatives"), { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT_DIR, "positives"), { recursive: true });
  fs.mkdirSync(path.join(OUT_DIR, "negatives"), { recursive: true });

  const manifest = {
    generatedBy: "scripts/make-mark-fixtures.mjs",
    analysisInput: {
      maxLongestSide: MAX_DIM,
      note: "Every fixture has longest side 256 px — the downscaled frame the detector analyses (MAX_ANALYSIS_DIM).",
    },
    sources: {},
    fixtures: [],
  };

  for (const [name, meta] of Object.entries(SOURCES)) {
    const file = path.join(SRC_DIR, name);
    const bytes = fs.readFileSync(file);
    const png = PNG.sync.read(bytes);
    manifest.sources[name] = {
      ...meta,
      width: png.width,
      height: png.height,
      sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
    };
  }

  // positives
  const positiveSpecs = buildPositiveSpecs();
  positiveSpecs.forEach((spec, idx) => {
    const img = buildPositive(spec, idx);
    const fileRel = `positives/${spec.name}.png`;
    savePng(img, path.join(OUT_DIR, fileRel));
    manifest.fixtures.push({
      file: fileRel,
      label: "positive",
      class: spec.cls,
      width: img.w,
      height: img.h,
      params: {
        markHeightPx: spec.size,
        rotationDeg: spec.rot ?? 0,
        blurSigma: spec.blur ?? 0,
        contrast: spec.contrast ?? 1,
        background: spec.bg,
      },
      source: "sg-return-mark.png",
    });
  });

  // negatives
  const negatives = buildNegatives();
  for (const neg of negatives) {
    const fileRel = `negatives/${neg.name}.png`;
    savePng(neg.img, path.join(OUT_DIR, fileRel));
    manifest.fixtures.push({
      file: fileRel,
      label: "negative",
      class: neg.cls,
      width: neg.img.w,
      height: neg.img.h,
      params: {},
      source: neg.meta.source ?? "procedural (scripts/make-mark-fixtures.mjs)",
    });
  }

  fs.writeFileSync(path.join(OUT_DIR, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

  const posCount = manifest.fixtures.filter((f) => f.label === "positive").length;
  const negCount = manifest.fixtures.filter((f) => f.label === "negative").length;
  const classes = [...new Set(manifest.fixtures.filter((f) => f.label === "negative").map((f) => f.class))];
  console.log(`wrote ${posCount} positives and ${negCount} negatives to ${OUT_DIR}`);
  console.log(`negative classes (${classes.length}): ${classes.join(", ")}`);
  if (posCount < 40 || negCount < 40) {
    console.error("FAIL: fixture set below the 40 positives / 40 negatives minimum");
    process.exit(1);
  }
}

main();
