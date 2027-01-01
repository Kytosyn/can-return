// Held-out labelled fixtures for the SG Return deposit-mark detector.
//
// A *separate* set from fixtures/deposit-mark: different generator, different
// backgrounds, different degradations (perspective/keystone, cylindrical label
// curvature, anisotropic stretch, lighting gradients/vignette/specular glare,
// motion blur, defocus, sensor grain, JPEG-style block quantisation, colour
// cast), and a fresh negative suite (other circular logos, bottle caps, coffee
// rings, 10-cent text labels, receipts, shelves, coins, UI and document pages).
//
// Positives composite the same official SG Return 10c mark artwork
// (fixtures/deposit-mark/source/sg-return-mark.png) through an inverse-mapping
// compositor so rotation, scale, perspective and surface curvature are applied
// in one resample pass.
//
// Output: fixtures/deposit-mark-heldout/{positives,negatives}/*.png +
// manifest.json + README.md. Deterministic (seeded PRNG): re-running reproduces
// identical bytes.
//
// Usage: npm run fixtures:heldout

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, "..");
const OUT_DIR = path.join(REPO, "fixtures", "deposit-mark-heldout");
const ARTWORK = path.join(REPO, "fixtures", "deposit-mark", "source", "sg-return-mark.png");

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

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

// ---------------------------------------------------------------------------
// RGB canvas toolkit (Float32, 0..255)
// ---------------------------------------------------------------------------

function canvas(w, h, rgb = [250, 250, 248]) {
  const d = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) { d[i * 3] = rgb[0]; d[i * 3 + 1] = rgb[1]; d[i * 3 + 2] = rgb[2]; }
  return { w, h, d };
}

function cloneCanvas(c) { return { w: c.w, h: c.h, d: Float32Array.from(c.d) }; }

function blendPx(c, x, y, rgb, a) {
  x = Math.round(x); y = Math.round(y);
  if (x < 0 || y < 0 || x >= c.w || y >= c.h || a <= 0) return;
  if (a > 1) a = 1;
  const i = (y * c.w + x) * 3;
  c.d[i] += (rgb[0] - c.d[i]) * a;
  c.d[i + 1] += (rgb[1] - c.d[i + 1]) * a;
  c.d[i + 2] += (rgb[2] - c.d[i + 2]) * a;
}

function fillRect(c, x0, y0, x1, y1, rgb, a = 1) {
  x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0));
  x1 = Math.min(c.w, Math.round(x1)); y1 = Math.min(c.h, Math.round(y1));
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) blendPx(c, x, y, rgb, a);
}

function fillDisc(c, cx, cy, r, rgb, a = 1, edge = 1) {
  const x0 = Math.max(0, Math.floor(cx - r - 1)), x1 = Math.min(c.w - 1, Math.ceil(cx + r + 1));
  const y0 = Math.max(0, Math.floor(cy - r - 1)), y1 = Math.min(c.h - 1, Math.ceil(cy + r + 1));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const d = Math.hypot(x - cx, y - cy);
    if (d <= r - edge) blendPx(c, x, y, rgb, a);
    else if (d <= r + edge) blendPx(c, x, y, rgb, a * clamp((r + edge - d) / (2 * edge), 0, 1));
  }
}

function strokeRing(c, cx, cy, rOuter, rInner, rgb, a = 1) {
  const r = Math.max(rOuter, rInner) + 1;
  const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(c.w - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(c.h - 1, Math.ceil(cy + r));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const d = Math.hypot(x - cx, y - cy);
    if (d <= rOuter && d >= rInner) blendPx(c, x, y, rgb, a);
  }
}

/** Thick arc from angle a0 to a1 (radians, clockwise screen coords). */
function strokeArc(c, cx, cy, radius, thickness, a0, a1, rgb, a = 1) {
  const rO = radius + thickness / 2, rI = radius - thickness / 2;
  const x0 = Math.max(0, Math.floor(cx - rO - 1)), x1 = Math.min(c.w - 1, Math.ceil(cx + rO + 1));
  const y0 = Math.max(0, Math.floor(cy - rO - 1)), y1 = Math.min(c.h - 1, Math.ceil(cy + rO + 1));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const d = Math.hypot(x - cx, y - cy);
    if (d > rO || d < rI) continue;
    let ang = Math.atan2(y - cy, x - cx);
    if (ang < a0) ang += Math.PI * 2;
    if (ang <= a1) blendPx(c, x, y, rgb, a);
  }
}

function line(c, x0, y0, x1, y1, rgb, width = 1, a = 1) {
  const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2) + 1;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    fillDisc(c, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, width / 2, rgb, a);
  }
}

// 5x7 bitmap font (digits, punctuation, uppercase letters, a few lowercase).
const GLYPHS = {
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
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01110"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  J: ["00111", "00010", "00010", "00010", "00010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  c: ["00000", "00000", "01110", "10000", "10000", "10001", "01110"],
  a: ["00000", "00000", "01110", "00001", "01111", "10001", "01111"],
  e: ["00000", "00000", "01110", "10001", "11111", "10000", "01110"],
  t: ["00100", "00100", "01110", "00100", "00100", "00100", "00010"],
  r: ["00000", "00000", "10110", "11001", "10000", "10000", "10000"],
  n: ["00000", "00000", "10110", "11001", "10001", "10001", "10001"],
  u: ["00000", "00000", "10001", "10001", "10001", "10011", "01101"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
  $: ["00100", "01111", "10100", "01110", "00101", "11110", "00100"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
  "%": ["10001", "10010", "00100", "00100", "01000", "10001", "00001"],
  "/": ["00001", "00010", "00010", "00100", "01000", "01000", "10000"],
  ":": ["00000", "01100", "01100", "00000", "01100", "01100", "00000"],
};

function textWidth(text, scale) { return Math.max(0, text.length * 6 * scale - scale); }

function drawText(c, text, x, y, scale, rgb, a = 1) {
  let pen = x;
  for (const ch of text) {
    const g = GLYPHS[ch] ?? GLYPHS[" "];
    for (let row = 0; row < 7; row++) for (let col = 0; col < 5; col++) {
      if (g[row][col] === "1") fillRect(c, pen + col * scale, y + row * scale, pen + (col + 1) * scale, y + (row + 1) * scale, rgb, a);
    }
    pen += 6 * scale;
  }
  return pen - x;
}

function drawTextCentered(c, text, cx, y, scale, rgb, a = 1) {
  drawText(c, text, Math.round(cx - textWidth(text, scale) / 2), y, scale, rgb, a);
}

function drawBarcode(c, x, y, w, h, seed, { ink = [22, 22, 24], vertical = false, digits = "" } = {}) {
  const rnd = mulberry32(seed);
  const cw = vertical ? h : w, ch = vertical ? w : h;
  let p = 0;
  while (p < cw) {
    const bar = 1 + Math.floor(rnd() * 3);
    const gap = 1 + Math.floor(rnd() * 2);
    for (let i = 0; i < bar && p + i < cw; i++) {
      if (vertical) fillRect(c, x, y + p + i, x + ch, y + p + i + 1, ink, 0.95);
      else fillRect(c, x + p + i, y, x + p + i + 1, y + ch, ink, 0.95);
    }
    p += bar + gap;
  }
  if (digits && !vertical) drawText(c, digits, x, y + h + 2, Math.max(1, Math.round(h / 26)), ink, 0.9);
}

/** Dense text paragraph (rows of short strokes / words). */
function drawParagraph(c, x, y, w, rows, lineH, seed, rgb = [30, 30, 32], a = 0.85) {
  const rnd = mulberry32(seed);
  for (let r = 0; r < rows; r++) {
    let px = x;
    const yy = y + r * lineH;
    while (px < x + w) {
      const wordW = 4 + Math.floor(rnd() * 14);
      fillRect(c, px, yy, Math.min(x + w, px + wordW), yy + Math.max(2, lineH - 3), rgb, a);
      px += wordW + 3 + Math.floor(rnd() * 3);
    }
  }
}

// ---- photometric ops ----

function gaussianBlur(c, sigma) {
  if (sigma <= 0.05) return c;
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const k = [];
  let sum = 0;
  for (let i = -radius; i <= radius; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); k.push(v); sum += v; }
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  const tmp = new Float32Array(c.d.length), out = new Float32Array(c.d.length);
  for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) for (let ch = 0; ch < 3; ch++) {
    let acc = 0;
    for (let j = -radius; j <= radius; j++) acc += c.d[(y * c.w + clamp(x + j, 0, c.w - 1)) * 3 + ch] * k[j + radius];
    tmp[(y * c.w + x) * 3 + ch] = acc;
  }
  for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) for (let ch = 0; ch < 3; ch++) {
    let acc = 0;
    for (let j = -radius; j <= radius; j++) acc += tmp[(clamp(y + j, 0, c.h - 1) * c.w + x) * 3 + ch] * k[j + radius];
    out[(y * c.w + x) * 3 + ch] = acc;
  }
  return { w: c.w, h: c.h, d: out };
}

function motionBlur(c, dx, dy, len = 5) {
  const out = new Float32Array(c.d.length);
  for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) {
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < len; i++) {
      const t = (i / (len - 1)) - 0.5;
      const sx = clamp(Math.round(x + dx * t), 0, c.w - 1), sy = clamp(Math.round(y + dy * t), 0, c.h - 1);
      const j = (sy * c.w + sx) * 3;
      r += c.d[j]; g += c.d[j + 1]; b += c.d[j + 2];
    }
    const i = (y * c.w + x) * 3;
    out[i] = r / len; out[i + 1] = g / len; out[i + 2] = b / len;
  }
  return { w: c.w, h: c.h, d: out };
}

function addGrain(c, sigma, seed) {
  const rnd = mulberry32(seed);
  for (let i = 0; i < c.w * c.h; i++) {
    const n = ((rnd() + rnd() + rnd()) / 3 - 0.5) * 2 * Math.sqrt(3) * sigma;
    c.d[i * 3] = clamp(c.d[i * 3] + n, 0, 255);
    c.d[i * 3 + 1] = clamp(c.d[i * 3 + 1] + n * 0.9, 0, 255);
    c.d[i * 3 + 2] = clamp(c.d[i * 3 + 2] + n * 1.1, 0, 255);
  }
}

/** Multiply luminance by a linear gradient (left→right or top→bottom). */
function multiplyGradient(c, dir, from, to) {
  const out = cloneCanvas(c);
  for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) {
    const t = dir === "x" ? x / (c.w - 1) : y / (c.h - 1);
    const m = from + (to - from) * t;
    const i = (y * c.w + x) * 3;
    out.d[i] = clamp(c.d[i] * m, 0, 255);
    out.d[i + 1] = clamp(c.d[i + 1] * m, 0, 255);
    out.d[i + 2] = clamp(c.d[i + 2] * m, 0, 255);
  }
  return out;
}

function vignette(c, strength) {
  const out = cloneCanvas(c);
  const cx = (c.w - 1) / 2, cy = (c.h - 1) / 2;
  const rMax = Math.hypot(cx, cy);
  for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) {
    const t = Math.hypot(x - cx, y - cy) / rMax;
    const m = 1 - strength * t * t;
    const i = (y * c.w + x) * 3;
    out.d[i] = clamp(c.d[i] * m, 0, 255);
    out.d[i + 1] = clamp(c.d[i + 1] * m, 0, 255);
    out.d[i + 2] = clamp(c.d[i + 2] * m, 0, 255);
  }
  return out;
}

function tint(c, tintRgb, amount) {
  const out = cloneCanvas(c);
  for (let i = 0; i < c.w * c.h; i++) {
    for (let ch = 0; ch < 3; ch++) out.d[i * 3 + ch] = clamp(c.d[i * 3 + ch] * (1 - amount) + tintRgb[ch] * amount, 0, 255);
  }
  return out;
}

/** Lift blacks / compress whites (washed-out print or over-exposed phone photo). */
function wash(c, lift, ceilMul) {
  const out = cloneCanvas(c);
  for (let i = 0; i < c.d.length; i++) out.d[i] = clamp(c.d[i] * ceilMul + lift, 0, 255);
  return out;
}

function dim(c, mul) {
  const out = cloneCanvas(c);
  for (let i = 0; i < c.d.length; i++) out.d[i] = clamp(c.d[i] * mul, 0, 255);
  return out;
}

/** Coarse JPEG-style artifact: per 8x8 block, average + quantise with a light noise. */
function jpegBlocks(c, seed, blockSize = 8, strength = 0.55) {
  const out = cloneCanvas(c);
  const rnd = mulberry32(seed);
  for (let by = 0; by < c.h; by += blockSize) for (let bx = 0; bx < c.w; bx += blockSize) {
    const y1 = Math.min(c.h, by + blockSize), x1 = Math.min(c.w, bx + blockSize);
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = by; y < y1; y++) for (let x = bx; x < x1; x++) { const i = (y * c.w + x) * 3; r += c.d[i]; g += c.d[i + 1]; b += c.d[i + 2]; n++; }
    r /= n; g /= n; b /= n;
    const q = (v) => Math.round(v / 12) * 12;
    for (let y = by; y < y1; y++) for (let x = bx; x < x1; x++) {
      const i = (y * c.w + x) * 3;
      const j = (rnd() - 0.5) * 6;
      out.d[i] = clamp(c.d[i] * (1 - strength) + q(r) * strength + j, 0, 255);
      out.d[i + 1] = clamp(c.d[i + 1] * (1 - strength) + q(g) * strength + j, 0, 255);
      out.d[i + 2] = clamp(c.d[i + 2] * (1 - strength) + q(b) * strength + j, 0, 255);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Artwork compositor: rotation + scale + stretch + shear + keystone + cylinder
// ---------------------------------------------------------------------------

const artPng = PNG.sync.read(fs.readFileSync(ARTWORK));
const AW = artPng.width, AH = artPng.height;
const ALPHA = new Float32Array(AW * AH);
for (let y = 0; y < AH; y++) for (let x = 0; x < AW; x++) ALPHA[y * AW + x] = artPng.data[(y * AW + x) * 4 + 3] / 255;

function alphaAt(fx, fy) {
  if (fx < -0.5 || fy < -0.5 || fx > AW - 0.5 || fy > AH - 0.5) return 0;
  const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
  const g = (xx, yy) => (xx < 0 || yy < 0 || xx >= AW || yy >= AH ? 0 : ALPHA[yy * AW + xx]);
  const a = g(x0, y0) + (g(x0 + 1, y0) - g(x0, y0)) * tx;
  const b = g(x0, y0 + 1) + (g(x0 + 1, y0 + 1) - g(x0, y0 + 1)) * tx;
  return a + (b - a) * ty;
}

/**
 * Composite the SG Return mark onto `c`.
 *
 * sizePx      visible mark height in px (before rotation)
 * rot         in-plane rotation, degrees
 * sx, sy      anisotropic scale (>1 stretches)
 * shearX      horizontal shear factor (u += shear * v)
 * keystone    trapezoid: width scales by (1 + keystone * v / halfHeight)
 * cylinder    radius factor (r = cylinder * frame half-width); >0 wraps horizontally around a bottle
 * opacity     ink opacity (reduced print contrast)
 * ink         [r,g,b] ink colour
 * whitePatch  draw a white backing disc under the mark first (bright patch on a dark label)
 */
function composeMark(c, p) {
  const size = p.size;
  const scale = size / AH;
  const rot = (p.rot ?? 0) * Math.PI / 180;
  const cos = Math.cos(rot), sin = Math.sin(rot);
  const sx = p.sx ?? 1, sy = p.sy ?? 1;
  const shearX = p.shearX ?? 0;
  const keystone = p.keystone ?? 0;
  const cyl = p.cylinder ?? 0;
  const ink = p.ink ?? [22, 26, 22];
  const opacity = p.opacity ?? 1;
  const cx = p.cx, cy = p.cy;
  const extent = Math.ceil(size * 0.75 * Math.max(sx, 1) + Math.abs(shearX) * size * 0.6 + Math.abs(keystone) * size);
  const halfW = c.w / 2;

  if (p.whitePatch) fillDisc(c, cx, cy, size * 0.56, [250, 250, 246], 1, 1);

  const y0 = Math.max(0, Math.floor(cy - extent)), y1 = Math.min(c.h - 1, Math.ceil(cy + extent));
  const x0 = Math.max(0, Math.floor(cx - extent)), x1 = Math.min(c.w - 1, Math.ceil(cx + extent));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    let dx = x - cx, dy = y - cy;
    // inverse cylinder: arc length on a bottle of radius r
    if (cyl > 0) {
      const r = cyl * halfW;
      const t = clamp(dx / r, -0.98, 0.98);
      dx = r * Math.asin(t);
      // curvature also foreshortens the vertical extent slightly near the sides
      dy = dy / Math.max(0.55, Math.cos(Math.asin(t)));
    }
    // inverse keystone (width shrinks/grows with v)
    if (keystone !== 0) dx = dx / (1 + keystone * (dy / (size * 0.5)));
    // inverse shear
    if (shearX !== 0) dx = dx - shearX * dy;
    // inverse rotation
    const u = dx * cos + dy * sin;
    const v = -dx * sin + dy * cos;
    // inverse anisotropic scale → artwork pixel coordinates
    const ax = (u / sx) / scale + (AW - 1) / 2;
    const ay = (v / sy) / scale + (AH - 1) / 2;
    const a = alphaAt(ax, ay) * opacity;
    if (a > 0.004) blendPx(c, x, y, ink, a);
  }
}

// ---------------------------------------------------------------------------
// Backgrounds
// ---------------------------------------------------------------------------

const BG = {
  white: (c) => fillRect(c, 0, 0, c.w, c.h, [252, 252, 250]),
  cream: (c) => fillRect(c, 0, 0, c.w, c.h, [238, 232, 214]),
  paleGreen: (c) => fillRect(c, 0, 0, c.w, c.h, [214, 232, 208]),
  lightBlue: (c) => fillRect(c, 0, 0, c.w, c.h, [206, 222, 236]),
  bottleLabel: (c, seed) => {
    fillRect(c, 0, 0, c.w, c.h, [246, 244, 238]);
    fillRect(c, 0, Math.round(c.h * 0.12), c.w, Math.round(c.h * 0.2), [22, 84, 56]);
    drawTextCentered(c, "FRESH", c.w / 2, Math.round(c.h * 0.13), 3, [248, 248, 240]);
    drawParagraph(c, 10, Math.round(c.h * 0.24), c.w - 20, 3, 9, seed);
    drawBarcode(c, 14, Math.round(c.h * 0.55), 90, 34, seed + 3, { digits: "8881234567890" });
    drawParagraph(c, 118, Math.round(c.h * 0.55), c.w - 130, 5, 8, seed + 5);
  },
  silverCan: (c, seed) => {
    for (let x = 0; x < c.w; x++) {
      const t = x / (c.w - 1);
      const v = 150 + 80 * Math.sin(t * Math.PI) + 14 * Math.sin(t * 19);
      for (let y = 0; y < c.h; y++) blendPx(c, x, y, [v, v + 2, v + 6], 1);
    }
    fillRect(c, Math.round(c.w * 0.31), 0, Math.round(c.w * 0.36), c.h, [255, 255, 255], 0.35);
    drawParagraph(c, 8, Math.round(c.h * 0.12), c.w - 16, 4, 10, seed, [40, 44, 52], 0.55);
  },
  darkCan: (c) => {
    fillRect(c, 0, 0, c.w, c.h, [26, 32, 48]);
    fillRect(c, 0, 0, c.w, Math.round(c.h * 0.16), [38, 46, 66]);
  },
  shelf: (c, seed) => {
    const rnd = mulberry32(seed);
    fillRect(c, 0, 0, c.w, c.h, [70, 72, 74]);
    // out-of-focus coloured blobs behind
    for (let i = 0; i < 16; i++) {
      const cols = [[180, 60, 50], [50, 120, 170], [200, 180, 60], [60, 150, 80], [220, 220, 220], [140, 90, 160]];
      fillDisc(c, rnd() * c.w, rnd() * c.h, 8 + rnd() * 26, cols[Math.floor(rnd() * cols.length)], 0.55, 4);
    }
    fillRect(c, 0, Math.round(c.h * 0.62), c.w, c.h, [200, 196, 190]);
    fillRect(c, 0, Math.round(c.h * 0.62), c.w, Math.round(c.h * 0.65), [120, 118, 112]);
  },
};

// ---------------------------------------------------------------------------
// Positive specs
// ---------------------------------------------------------------------------

function buildPositives() {
  const specs = [];
  const add = (name, cls, p) => specs.push({ name: `pos-${name}`, cls, ...p });

  // A. rotations beyond the fixture range (±45°) (6)
  add("rot-m45-s072", "heldout-rotation", { size: 72, rot: -45, bg: "cream", blur: 0.6, jitter: 0.5 });
  add("rot-p45-s096", "heldout-rotation", { size: 96, rot: 45, bg: "bottleLabel", blur: 0.7, jitter: 0.5 });
  add("rot-p35-s048", "heldout-rotation", { size: 48, rot: 35, bg: "white", blur: 0.5, jitter: 0.6 });
  add("rot-m25-s120", "heldout-rotation", { size: 120, rot: -25, bg: "bottleLabel", blur: 0.8, jitter: 0.4 });
  add("rot-p15-s160", "heldout-rotation", { size: 160, rot: 15, bg: "paleGreen", blur: 0.6, jitter: 0.3, frame: [256, 256] });
  add("rot-m40-s056", "heldout-rotation", { size: 56, rot: -40, bg: "silverCan", blur: 0.7, jitter: 0.5 });

  // B. geometric warps: perspective, stretch, shear, cylinder (6)
  add("warp-keystone-08", "heldout-geometry", { size: 100, rot: 0, bg: "cream", keystone: 0.08, jitter: 0.4 });
  add("warp-keystone-14-rot", "heldout-geometry", { size: 84, rot: 8, bg: "white", keystone: 0.14, jitter: 0.4 });
  add("warp-stretch-x", "heldout-geometry", { size: 96, rot: -5, bg: "bottleLabel", sx: 1.1, jitter: 0.4 });
  add("warp-squash-x", "heldout-geometry", { size: 96, rot: 10, bg: "paleGreen", sx: 0.9, jitter: 0.4 });
  add("warp-shear", "heldout-geometry", { size: 110, rot: 0, bg: "cream", shearX: 0.1, jitter: 0.4 });
  add("warp-cylinder-bottle", "heldout-geometry", { size: 120, rot: 0, bg: "bottleLabel", cylinder: 1.4, jitter: 0.3 });

  // C. lighting / print contrast (6)
  add("light-gradient-strong", "heldout-lighting", { size: 100, rot: 0, bg: "cream", gradient: ["x", 0.45, 1.05], jitter: 0.4 });
  add("light-vignette", "heldout-lighting", { size: 88, rot: 6, bg: "white", vig: 0.35, jitter: 0.4 });
  add("light-specular", "heldout-lighting", { size: 90, rot: -8, bg: "silverCan", blur: 0.5, specular: 0.55, jitter: 0.4 });
  add("light-warm-tint", "heldout-lighting", { size: 76, rot: 12, bg: "paleGreen", tint: [[255, 214, 170], 0.28], jitter: 0.5 });
  add("light-low-contrast", "heldout-lighting", { size: 110, rot: 0, bg: "lightBlue", opacity: 0.5, jitter: 0.4 });
  add("light-washed", "heldout-lighting", { size: 96, rot: -14, bg: "bottleLabel", wash: [34, 0.78], jitter: 0.4 });

  // D. camera artifacts (6)
  add("cam-motion-blur", "heldout-camera", { size: 100, rot: -10, bg: "cream", mblur: [5, 1], jitter: 0.4 });
  add("cam-defocus", "heldout-camera", { size: 110, rot: 12, bg: "bottleLabel", blur: 2.0, jitter: 0.3 });
  add("cam-grain", "heldout-camera", { size: 84, rot: 20, bg: "paleGreen", grain: 6, jitter: 0.5 });
  add("cam-jpeg-blocks", "heldout-camera", { size: 96, rot: 0, bg: "white", jpeg: 0.6, grain: 2.5, jitter: 0.3 });
  add("cam-dim", "heldout-camera", { size: 120, rot: -15, bg: "cream", dim: 0.55, grain: 3, jitter: 0.3 });
  add("cam-combined", "heldout-camera", { size: 90, rot: 25, bg: "bottleLabel", blur: 1.2, grain: 4, gradient: ["y", 0.6, 1.05], jitter: 0.4 });

  // E. surfaces / print contexts (6)
  add("surf-white-patch-dark", "heldout-surface", { size: 100, rot: 0, bg: "darkCan", whitePatch: true, jitter: 0.3 });
  add("surf-silver-reflect", "heldout-surface", { size: 84, rot: -12, bg: "silverCan", blur: 0.8, specular: 0.35, jitter: 0.4 });
  add("surf-label-clutter", "heldout-surface", { size: 72, rot: 8, bg: "bottleLabel", jitter: 0.5 });
  add("surf-small-38", "heldout-surface", { size: 38, rot: 18, bg: "bottleLabel", blur: 0.5, jitter: 0.5 });
  add("surf-large-190", "heldout-surface", { size: 190, rot: -5, bg: "paleGreen", jitter: 0.1, frame: [256, 256] });
  add("surf-shelf-photo", "heldout-surface", { size: 90, rot: 0, bg: "shelf", grain: 3, blur: 0.8, jitter: 0.4 });

  return specs;
}

function renderPositive(spec, idx) {
  const seed = 0x5000 + idx * 1319;
  const rnd = mulberry32(seed);
  let fw, fh;
  if (spec.frame) [fw, fh] = spec.frame;
  else if (spec.size >= 150) [fw, fh] = [256, 256];
  else [fw, fh] = idx % 3 === 0 ? [256, 144] : idx % 3 === 1 ? [256, 192] : [256, 144];
  const c = canvas(fw, fh);
  (BG[spec.bg] ?? BG.white)(c, seed + 11);

  const cx = fw / 2 + (rnd() * 2 - 1) * (spec.jitter ?? 0.4) * (fw * 0.18);
  const cy = fh / 2 + (rnd() * 2 - 1) * (spec.jitter ?? 0.4) * (fh * 0.16);
  const inkVar = [[22, 26, 22], [16, 60, 34], [24, 24, 28], [10, 40, 70]][Math.floor(rnd() * 4)];
  composeMark(c, { size: spec.size, rot: spec.rot ?? 0, sx: spec.sx, shearX: spec.shearX, keystone: spec.keystone, cylinder: spec.cylinder, opacity: spec.opacity ?? 1, ink: inkVar, whitePatch: spec.whitePatch, cx, cy });

  let out = c;
  if (spec.mblur) out = motionBlur(out, spec.mblur[0], spec.mblur[1], 6);
  if (spec.blur) out = gaussianBlur(out, spec.blur);
  if (spec.specular) {
    // diagonal glare band across the can
    for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
      const t = (x * 0.6 + y) / (out.w * 0.6 + out.h);
      const g = Math.max(0, 1 - Math.abs(t - 0.45) * 9) * spec.specular;
      if (g > 0) blendPx(out, x, y, [255, 255, 255], g);
    }
  }
  if (spec.gradient) out = multiplyGradient(out, spec.gradient[0], spec.gradient[1], spec.gradient[2]);
  if (spec.vig) out = vignette(out, spec.vig);
  if (spec.tint) out = tint(out, spec.tint[0], spec.tint[1]);
  if (spec.dim) out = dim(out, spec.dim);
  if (spec.wash) out = wash(out, spec.wash[0], spec.wash[1]);
  if (spec.jpeg) out = jpegBlocks(out, seed + 17, 8, spec.jpeg);
  if (spec.grain) addGrain(out, spec.grain, seed + 23);
  return out;
}

// ---------------------------------------------------------------------------
// Negative specs
// ---------------------------------------------------------------------------

/** Generic 3-arrow recycle ring (not the SG Return mark). */
function drawRecycleRing(c, cx, cy, r, rgb, opts = {}) {
  const thick = r * 0.22;
  for (let k = 0; k < 3; k++) {
    const a0 = (k * 2 * Math.PI) / 3 - 0.35;
    const a1 = ((k + 1) * 2 * Math.PI) / 3 - 0.75;
    strokeArc(c, cx, cy, r - thick / 2, thick, a0, a1, rgb);
    // arrowhead: triangle at the tail end
    const ang = a1;
    const tip = [cx + Math.cos(ang) * (r - thick * 0.9), cy + Math.sin(ang) * (r - thick * 0.9)];
    const back = ang + 0.5;
    const p1 = [cx + Math.cos(back) * (r - thick * 1.6), cy + Math.sin(back) * (r - thick * 1.6)];
    const p2 = [cx + Math.cos(back + 0.42) * (r + thick * 0.15), cy + Math.sin(back + 0.42) * (r + thick * 0.15)];
    for (let i = 0; i <= 40; i++) for (let j = 0; j <= 40; j++) {
      const u = i / 40, v = j / 40;
      if (u + v > 1) continue;
      const x = tip[0] * (1 - u - v) + p1[0] * u + p2[0] * v;
      const y = tip[1] * (1 - u - v) + p1[1] * u + p2[1] * v;
      blendPx(c, x, y, rgb, 1);
    }
  }
  if (opts.text) drawTextCentered(c, opts.text, cx, cy - 3, opts.textScale ?? 2, rgb);
}

function drawBottleCap(c, cx, cy, r, rgb) {
  fillDisc(c, cx, cy, r, rgb, 1, 1.5);
  strokeRing(c, cx, cy, r, r * 0.86, [rgb[0] * 1.25, rgb[1] * 1.25, rgb[2] * 1.25], 0.9);
  for (let k = 0; k < 28; k++) {
    const a = (k / 28) * Math.PI * 2;
    line(c, cx + Math.cos(a) * r * 0.86, cy + Math.sin(a) * r * 0.86, cx + Math.cos(a) * r * 1.02, cy + Math.sin(a) * r * 1.02, [30, 30, 30], 2, 0.5);
  }
  strokeRing(c, cx, cy, r * 0.72, r * 0.68, [240, 240, 236], 0.9);
  drawTextCentered(c, "DRINK", cx, cy - 4, Math.max(1, Math.round(r / 12)), [240, 238, 230], 0.9);
}

function drawCoin(c, cx, cy, r, base, rim, text) {
  fillDisc(c, cx, cy, r, base, 1, 1.2);
  strokeRing(c, cx, cy, r, r * 0.9, rim, 1);
  strokeRing(c, cx, cy, r * 0.62, r * 0.57, rim, 0.8);
  drawTextCentered(c, text, cx, cy - Math.round(r * 0.22), Math.max(1, Math.round(r / 9)), rim);
}

function buildNegatives() {
  const out = [];
  const add = (name, cls, draw) => out.push({ name: `neg-${name}`, cls, draw });

  // A. other circular marks / logos / objects (8)
  add("logo-recycle-green", "logo", (c, s) => { BG.cream(c); drawRecycleRing(c, c.w / 2, c.h / 2, 44, [24, 112, 60]); });
  add("logo-recycle-black-text", "logo", (c, s) => { BG.white(c); drawRecycleRing(c, c.w / 2, c.h / 2, 42, [30, 30, 32], { text: "RECYCLE", textScale: 1 }); });
  add("logo-sg-badge", "logo", (c, s) => {
    BG.paleGreen(c);
    fillDisc(c, c.w / 2, c.h / 2, 44, [244, 244, 238], 1, 1.2);
    strokeRing(c, c.w / 2, c.h / 2, 44, 39, [20, 70, 44], 1);
    drawTextCentered(c, "SG", c.w / 2, c.h / 2 - 12, 4, [20, 70, 44]);
  });
  add("logo-10c-stamp", "logo", (c, s) => {
    BG.cream(c);
    strokeRing(c, c.w / 2, c.h / 2, 46, 41, [40, 40, 44], 0.95);
    drawTextCentered(c, "10c", c.w / 2, c.h / 2 - 22, 4, [40, 40, 44]);
    drawTextCentered(c, "RETURN", c.w / 2, c.h / 2 + 10, 2, [40, 40, 44]);
  });
  add("logo-bottle-cap", "logo", (c, s) => { BG.bottleLabel(c, s); drawBottleCap(c, c.w / 2, c.h / 2, 40, [30, 92, 160]); });
  add("logo-coffee-ring", "logo", (c, s) => {
    BG.cream(c);
    strokeRing(c, c.w / 2, c.h / 2, 46, 40, [126, 84, 46], 0.55);
    strokeRing(c, c.w / 2 + 3, c.h / 2 + 2, 44, 39, [110, 70, 38], 0.35);
  });
  add("logo-fnb-badge-photo", "logo", (c, s) => {
    BG.bottleLabel(c, s);
    // filled circular badge with stacked text bars (resembles promo roundel, not the mark)
    fillDisc(c, c.w / 2, c.h / 2, 46, [190, 34, 34], 1, 1.2);
    strokeRing(c, c.w / 2, c.h / 2, 46, 42, [250, 228, 190], 1);
    drawTextCentered(c, "RETURN", c.w / 2, c.h / 2 - 20, 2, [250, 240, 230]);
    drawTextCentered(c, "HERE", c.w / 2, c.h / 2 + 4, 3, [250, 240, 230]);
  });
  add("logo-arrow-square", "logo", (c, s) => {
    BG.white(c);
    fillRect(c, c.w / 2 - 40, c.h / 2 - 40, c.w / 2 + 40, c.h / 2 + 40, [26, 100, 150]);
    for (let k = 0; k < 3; k++) line(c, c.w / 2 - 24 + k * 24, c.h / 2 + 20, c.w / 2 - 24 + k * 24, c.h / 2 - 16, [250, 250, 250], 6);
  });

  // B. labels, stickers, text (7)
  add("label-10c-text", "label", (c, s) => {
    BG.bottleLabel(c, s);
    drawText(c, "10c DEPOSIT", 22, c.h - 44, 2, [26, 26, 28]);
  });
  add("label-price-round", "label", (c, s) => {
    BG.cream(c);
    fillDisc(c, c.w / 2, c.h / 2, 44, [250, 250, 240], 1, 1.2);
    strokeRing(c, c.w / 2, c.h / 2, 44, 41, [200, 30, 30], 1);
    drawTextCentered(c, "$1.20", c.w / 2, c.h / 2 - 10, 3, [200, 30, 30]);
  });
  add("label-promo-starburst", "label", (c, s) => {
    BG.bottleLabel(c, s);
    const cx = c.w / 2, cy = c.h / 2, r = 46;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const rr = k % 2 === 0 ? r : r * 0.78;
      line(c, cx, cy, cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, [226, 60, 40], 4, 0.95);
    }
    fillDisc(c, cx, cy, r * 0.82, [232, 70, 44], 1, 1);
    drawTextCentered(c, "SAVE", cx, cy - 16, 2, [255, 250, 240]);
    drawTextCentered(c, "20%", cx, cy + 2, 3, [255, 250, 240]);
  });
  add("label-barcode", "label", (c, s) => { BG.white(c); drawBarcode(c, 40, 24, 176, 76, s + 1, { digits: "8881234567890" }); });
  add("label-nutrition-table", "label", (c, s) => {
    BG.cream(c);
    fillRect(c, 30, 16, c.w - 30, c.h - 16, [250, 250, 246], 1);
    for (let r = 0; r < 9; r++) {
      fillRect(c, 36, 22 + r * 12, c.w - 36, 23 + r * 12, [40, 40, 44], 0.8);
      drawParagraph(c, 40, 27 + r * 12, c.w - 90, 1, 6, s + r);
    }
  });
  add("label-ingredients", "label", (c, s) => { BG.cream(c); drawParagraph(c, 14, 18, c.w - 28, 17, 7, s); });
  add("label-qr", "label", (c, s) => {
    BG.bottleLabel(c, s);
    const rnd = mulberry32(s);
    const bx = 40, by = 30, cell = 6, n = 26;
    fillRect(c, bx, by, bx + cell * n, by + cell * n, [250, 250, 250], 1);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (rnd() > 0.5) fillRect(c, bx + i * cell, by + j * cell, bx + (i + 1) * cell, by + (j + 1) * cell, [22, 22, 24], 1);
  });

  // C. scenes / textures (7)
  add("scene-shelf-blur", "scene", (c, s) => { BG.shelf(c, s); });
  add("scene-can-shine", "scene", (c, s) => { BG.silverCan(c, s); });
  add("scene-paper", "scene", (c, s) => {
    BG.cream(c);
    const rnd = mulberry32(s);
    for (let i = 0; i < 400; i++) fillRect(c, rnd() * c.w, rnd() * c.h, rnd() * c.w + 2, rnd() * c.h + 2, [200, 190, 170], 0.1);
  });
  add("scene-fabric", "scene", (c, s) => {
    BG.white(c);
    for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) if ((x + y) % 3 === 0) blendPx(c, x, y, [180, 176, 168], 0.35);
  });
  add("scene-noise", "scene", (c, s) => { const rnd = mulberry32(s); for (let i = 0; i < c.w * c.h; i++) { const v = rnd() * 255; c.d[i * 3] = v; c.d[i * 3 + 1] = v; c.d[i * 3 + 2] = v; } });
  add("scene-checker-rot", "scene", (c, s) => {
    BG.white(c);
    for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) {
      const u = (x * 0.94 + y * 0.34) / 7, v = (-x * 0.34 + y * 0.94) / 7;
      if ((Math.floor(u) + Math.floor(v)) % 2 === 0) blendPx(c, x, y, [24, 24, 24], 1);
    }
  });
  add("scene-receipt", "scene", (c, s) => {
    fillRect(c, 0, 0, c.w, c.h, [244, 240, 228]);
    drawParagraph(c, 20, 16, c.w - 40, 10, 9, s, [50, 46, 40]);
    drawBarcode(c, 52, 110, 130, 34, s + 9, { digits: "0001234" });
  });

  // D. camera / documents / photos (8)
  add("cam-coin-10c", "camera", (c, s) => { BG.cream(c); drawCoin(c, c.w / 2, c.h / 2, 44, [198, 178, 132], [120, 102, 60], "10"); });
  add("cam-coin-50c", "camera", (c, s) => { BG.bottleLabel(c, s); drawCoin(c, c.w / 2, c.h / 2, 46, [204, 190, 150], [110, 96, 58], "50"); });
  add("cam-target-rings", "camera", (c, s) => {
    BG.white(c);
    for (let k = 0; k < 4; k++) strokeRing(c, c.w / 2, c.h / 2, 50 - k * 11, 46 - k * 11, [30, 30, 34], 1);
    fillDisc(c, c.w / 2, c.h / 2, 8, [30, 30, 34], 1);
  });
  add("cam-text-columns", "camera", (c, s) => { BG.white(c); drawParagraph(c, 8, 10, 110, 14, 8, s); drawParagraph(c, 138, 10, 110, 14, 8, s + 3); });
  add("cam-doc-page", "camera", (c, s) => {
    BG.white(c);
    drawText(c, "DEPOSIT SCHEME", 14, 12, 2, [20, 20, 22]);
    drawParagraph(c, 14, 32, c.w - 28, 12, 8, s);
  });
  add("app-ui-blocks", "camera", (c, s) => {
    fillRect(c, 0, 0, c.w, c.h, [12, 14, 20]);
    fillRect(c, 16, 14, c.w - 16, 30, [30, 34, 46]);
    for (let r = 0; r < 6; r++) fillRect(c, 16, 44 + r * 22, c.w - 32, 58 + r * 22, [26, 30, 40]);
    fillDisc(c, c.w - 44, c.h - 40, 16, [40, 110, 220], 0.9);
  });
  add("cam-bottle-photo", "camera", (c, s) => {
    BG.shelf(c, s);
    fillRect(c, c.w / 2 - 26, 18, c.w / 2 + 26, c.h - 6, [70, 140, 96], 0.95);
    fillRect(c, c.w / 2 - 26, 66, c.w / 2 + 26, 110, [236, 232, 220], 1);
    drawParagraph(c, c.w / 2 - 22, 70, 44, 3, 8, s);
  });
  add("cam-sg-return-text", "camera", (c, s) => {
    // plain text mentioning the scheme's wording, no circular mark at all
    BG.white(c);
    drawText(c, "10c SG RETURN", 12, 20, 2, [24, 24, 26]);
    drawParagraph(c, 12, 44, c.w - 24, 10, 8, s);
  });

  return out;
}

function renderNegative(spec, idx) {
  const seed = 0x9000 + idx * 977;
  const frame = idx % 3 === 0 ? [256, 144] : idx % 3 === 1 ? [256, 192] : [256, 144];
  const c = canvas(frame[0], frame[1]);
  spec.draw(c, seed);
  if (idx % 4 === 1) addGrain(c, 2.5, seed + 3);
  if (idx % 5 === 2) return gaussianBlur(c, 0.7);
  return c;
}

// ---------------------------------------------------------------------------
// PNG output + manifest
// ---------------------------------------------------------------------------

function toPng(c) {
  const png = new PNG({ width: c.w, height: c.h });
  for (let i = 0; i < c.w * c.h; i++) {
    png.data[i * 4] = clamp(Math.round(c.d[i * 3]), 0, 255);
    png.data[i * 4 + 1] = clamp(Math.round(c.d[i * 3 + 1]), 0, 255);
    png.data[i * 4 + 2] = clamp(Math.round(c.d[i * 3 + 2]), 0, 255);
    png.data[i * 4 + 3] = 255;
  }
  return PNG.sync.write(png);
}

function main() {
  const posDir = path.join(OUT_DIR, "positives");
  const negDir = path.join(OUT_DIR, "negatives");
  fs.mkdirSync(posDir, { recursive: true });
  fs.mkdirSync(negDir, { recursive: true });
  for (const d of [posDir, negDir]) for (const f of fs.readdirSync(d)) if (f.endsWith(".png")) fs.unlinkSync(path.join(d, f));

  const fixtures = [];
  const posSpecs = buildPositives();
  posSpecs.forEach((spec, i) => {
    const c = renderPositive(spec, i);
    const file = `positives/${spec.name}.png`;
    fs.writeFileSync(path.join(OUT_DIR, file), toPng(c));
    const { name, cls, ...params } = spec;
    fixtures.push({ file, label: "positive", class: spec.cls, width: c.w, height: c.h, params, source: "sg-return-mark.png" });
  });

  const negSpecs = buildNegatives();
  negSpecs.forEach((spec, i) => {
    const c = renderNegative(spec, i);
    const file = `negatives/${spec.name}.png`;
    fs.writeFileSync(path.join(OUT_DIR, file), toPng(c));
    fixtures.push({ file, label: "negative", class: spec.cls, width: c.w, height: c.h, params: null, source: "procedural (scripts/make-heldout-fixtures.mjs)" });
  });

  const manifest = {
    generatedBy: "scripts/make-heldout-fixtures.mjs",
    note: "Separate held-out set for the SG Return deposit-mark detector: realistically varied warps, lighting, camera artifacts and print contexts. Not used to choose the decision threshold (that came from fixtures/deposit-mark).",
    analysisInput: { maxLongestSide: 256, note: "Every fixture has longest side 256 px — the downscaled frame the detector analyses (MAX_ANALYSIS_DIM)." },
    source: {
      artwork: "fixtures/deposit-mark/source/sg-return-mark.png",
      attribution: "© BCRS Ltd. (Beverage Container Return Scheme, Singapore) — official SG Return 10c deposit mark as published on bcrs.sg; used as a test fixture only.",
    },
    fixtures,
  };
  fs.writeFileSync(path.join(OUT_DIR, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log(`wrote ${fixtures.length} held-out fixtures to ${path.relative(REPO, OUT_DIR)}`);
  console.log(`positives: ${fixtures.filter((f) => f.label === "positive").length}, negatives: ${fixtures.filter((f) => f.label === "negative").length}`);
}

if (process.argv[1] && process.argv[1].endsWith("make-heldout-fixtures.mjs")) main();

