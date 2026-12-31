// Negative-control suite for the deposit-mark detector.
//
// Every frame below is generated in code (no image assets, no network, no
// fixtures) and contains NO BCRS Deposit Mark. analyzeDepositMark() must
// return detected:false for all of them — previously it returned
// detected:true with a green ✅ and 56–94% on almost every one of these.
//
// A synthetic positive control at the end renders the mark's lettering from
// the in-code glyph table (see src/lib/deposit-mark/mark-text.ts) to prove
// the gate is not simply "always false". It is clearly labelled synthetic —
// it is NOT a real photo of a container.
//
// Usage: npm run check:mark-negatives   (plain Node >= 22.6, strips TS types)

import { analyzeDepositMark } from "../src/lib/deposit-mark/analyze.ts";
import { tokenBitmap } from "../src/lib/deposit-mark/mark-text.ts";

const W = 256;
const H = 256;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function newFrame(fill = 255, width = W, height = H) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = fill;
    data[i * 4 + 3] = 255;
  }
  return { data, width, height };
}

function setPx(frame, x, y, v) {
  if (x < 0 || y < 0 || x >= frame.width || y >= frame.height) return;
  const i = (y * frame.width + x) * 4;
  frame.data[i] = frame.data[i + 1] = frame.data[i + 2] = v;
  frame.data[i + 3] = 255;
}

function fillRect(frame, x0, y0, x1, y1, v) {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) setPx(frame, x, y, v);
}

function fillDisc(frame, cx, cy, r, v) {
  for (let y = -r; y <= r; y++)
    for (let x = -r; x <= r; x++)
      if (x * x + y * y <= r * r) setPx(frame, cx + x, cy + y, v);
}

/** Draw one of the in-code glyph tokens, scaled to glyph height `gh`, top-left at (x0,y0). */
function drawToken(frame, token, x0, y0, gh, v) {
  const base = tokenBitmap(token);
  const baseH = base.length;
  const baseW = base[0].length;
  const w = Math.max(1, Math.round((baseW * gh) / baseH));
  for (let y = 0; y < gh; y++) {
    const sy = Math.min(baseH - 1, Math.floor((y * baseH) / gh));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(baseW - 1, Math.floor((x * baseW) / w));
      if (base[sy][sx] === "#") setPx(frame, x0 + x, y0 + y, v);
    }
  }
  return w;
}

// ---------------------------------------------------------------------------
// Negative controls: every frame has no deposit mark in it.
// ---------------------------------------------------------------------------

function barcodePatch() {
  const f = newFrame(238); // white label
  fillRect(f, 64, 100, 192, 156, 246); // quiet zone panel
  const rand = mulberry32(0xba4c0de);
  let x = 70;
  while (x < 186) {
    const bw = 1 + Math.floor(rand() * 3);
    fillRect(f, x, 106, Math.min(186, x + bw), 150, 16);
    x += bw + 1 + Math.floor(rand() * 3);
  }
  return f;
}

function barcodeWithTextLine() {
  const f = barcodePatch();
  // a line of small text-like strokes below the barcode (no circle, no mark)
  for (let i = 0; i < 14; i++) {
    const bx = 66 + i * 9;
    fillRect(f, bx, 168, bx + 2, 178, 20);
    fillRect(f, bx + 3, 168, bx + 5, 170, 20);
    fillRect(f, bx + 3, 176, bx + 5, 178, 20);
  }
  return f;
}

function solidDisc() {
  const f = newFrame(230);
  fillDisc(f, W / 2, H / 2, 34, 24); // any brand roundel, no mark lettering
  return f;
}

function thinRing() {
  const f = newFrame(235);
  const cx = W / 2;
  const cy = H / 2;
  const r = 36;
  for (let y = -r; y <= r; y++)
    for (let x = -r; x <= r; x++) {
      const d2 = x * x + y * y;
      if (d2 <= r * r && d2 >= (r - 2) * (r - 2)) setPx(f, cx + x, cy + y, 20);
    }
  return f;
}

function checkerboard4() {
  const f = newFrame(240);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) setPx(f, x, y, ((x >> 2) + (y >> 2)) % 2 === 0 ? 250 : 12);
  return f;
}

function verticalBars() {
  const f = newFrame(240);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) if (x % 8 < 3) setPx(f, x, y, 15);
  return f;
}

function horizontalStrokes() {
  const f = newFrame(238);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) if (y % 10 < 4) setPx(f, x, y, (y + (x >> 4)) % 20 < 10 ? 15 : 30);
  return f;
}

function randomNoise() {
  const f = newFrame(128);
  const rand = mulberry32(0x1234abcd);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) setPx(f, x, y, Math.floor(rand() * 255));
  return f;
}

function noisyGradient() {
  const f = newFrame(128);
  const rand = mulberry32(0x5eed1234);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const base = (x / W) * 180 + (y / H) * 60;
      setPx(f, x, y, Math.max(0, Math.min(255, Math.floor(base + (rand() - 0.5) * 26))));
    }
  return f;
}

/** The old synthetic "mark-like" frame from bench:disc — white disc, ring and 4 generic bars, no lettering. */
function roundelWithGenericBars() {
  const f = newFrame(150);
  const cx = W / 2;
  const cy = H / 2;
  const r = Math.round(Math.min(W, H) * 0.13);
  fillDisc(f, cx, cy, r, 245);
  for (let y = -r; y <= r; y++)
    for (let x = -r; x <= r; x++) {
      const d2 = x * x + y * y;
      if (d2 <= r * r && d2 >= (r - 2) * (r - 2)) setPx(f, cx + x, cy + y, 15);
    }
  for (let i = 0; i < 4; i++) {
    const bx = cx - r * 0.5 + i * r * 0.3;
    fillRect(f, Math.round(bx), Math.round(cy - r * 0.25), Math.round(bx + Math.max(2, r * 0.12)), Math.round(cy + r * 0.25), 15);
  }
  return f;
}

function uniform(v) {
  return newFrame(v);
}

// ---------------------------------------------------------------------------
// Synthetic positive control (NOT a real photo).
// ---------------------------------------------------------------------------

function syntheticMark() {
  const f = newFrame(150);
  const cx = W / 2;
  const cy = H / 2;
  const r = 36;
  fillDisc(f, cx, cy, r, 248);
  for (let y = -r; y <= r; y++)
    for (let x = -r; x <= r; x++) {
      const d2 = x * x + y * y;
      if (d2 <= r * r && d2 >= (r - 2) * (r - 2)) setPx(f, cx + x, cy + y, 18);
    }
  const line1 = tokenBitmap("10c");
  const gh1 = 14;
  const w1 = Math.round((line1[0].length * gh1) / 7);
  drawToken(f, "10c", Math.round(cx - w1 / 2), cy - 20, gh1, 18);
  const line2 = tokenBitmap("SG Return");
  const gh2 = 9;
  const w2 = Math.round((line2[0].length * gh2) / 7);
  drawToken(f, "SG Return", Math.round(cx - w2 / 2), cy + 6, gh2, 18);
  return f;
}

// ---------------------------------------------------------------------------

const negatives = [
  ["barcode patch, quiet zones around", barcodePatch()],
  ["barcode patch + text line below", barcodeWithTextLine()],
  ["solid dark disc (brand roundel, no text)", solidDisc()],
  ["thin ring outline", thinRing()],
  ["4px checkerboard", checkerboard4()],
  ["vertical bars only (x % 8 < 3)", verticalBars()],
  ["horizontal text-like strokes", horizontalStrokes()],
  ["random noise, no printed pattern", randomNoise()],
  ["noisy gradient photo, no printed pattern", noisyGradient()],
  ["white disc + ring + 4 generic bars (no lettering)", roundelWithGenericBars()],
  ["uniform white", uniform(255)],
  ["uniform black", uniform(0)],
  ["uniform mid grey", uniform(128)],
];

const positives = [["synthetic '10c' + 'SG Return' mark (rendered from the in-code glyph table — NOT a real photo)", syntheticMark()]];

let failures = 0;
console.log(`deposit-mark negative controls (${W}x${H}, deterministic, generated in code, no image assets)`);
console.log("");
console.log("NEGATIVES — every row must be detected=false:");
console.log(`${"frame".padEnd(64)}  detected  status      tokens  shape   contrast  time`);
for (const [name, frame] of negatives) {
  const t0 = performance.now();
  const r = analyzeDepositMark(frame);
  const ms = performance.now() - t0;
  const ok = r.detected === false;
  if (!ok) failures++;
  console.log(
    `${name.padEnd(64)}  ${String(r.detected).padEnd(8)}  ${r.status.padEnd(10)}  ${JSON.stringify(r.textRead ?? []).padEnd(6)}  ${r.signals.circularShape.toFixed(2)}    ${r.signals.colorContrast.toFixed(2)}      ${ms.toFixed(1)} ms  ${ok ? "PASS" : "FAIL"}`,
  );
  if (!ok) console.log(`    !! detected=true from shape/contrast alone — reason: ${r.reason}`);
}

console.log("");
console.log("SYNTHETIC POSITIVE CONTROL — must be detected=true (evidence the gate is not 'always false'; NOT a real photo):");
for (const [name, frame] of positives) {
  const t0 = performance.now();
  const r = analyzeDepositMark(frame);
  const ms = performance.now() - t0;
  const ok = r.detected === true && r.status === "verified";
  if (!ok) failures++;
  console.log(`${name}`);
  console.log(
    `  detected=${r.detected} status=${r.status} tokens=${JSON.stringify(r.textRead ?? [])} score=${r.confidence.toFixed(2)} shape=${r.signals.circularShape.toFixed(2)} ${ms.toFixed(1)} ms  ${ok ? "PASS" : "FAIL"}`,
  );
  console.log(`  reason: ${r.reason}`);
}

console.log("");
if (failures > 0) {
  console.error(`FAIL: ${failures} case(s) did not match the expected verdict.`);
  process.exit(1);
}
console.log(`PASS: all ${negatives.length} negative controls returned detected=false and the synthetic positive control verified.`);
