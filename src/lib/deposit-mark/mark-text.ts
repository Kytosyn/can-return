/**
 * Reader for the BCRS Deposit Mark's own lettering ("10c" / "SG Return").
 *
 * analyzeDepositMark() used to set `detected: true` from shape/contrast/edge
 * density alone, which fired on barcodes, brand roundels, checkerboards and
 * noise. A `detected: true` now requires this module to actually read the
 * mark's text inside the candidate region: a deterministic template match
 * against 5x7 bitmap glyphs defined in code below.
 *
 * No OCR library, no ML model, no network, no image assets, no DOM — plain
 * integer arrays over the grayscale frame, so it runs in Node for the
 * negative-control suite (scripts/check-deposit-mark-negatives.mjs) and on
 * device in the scanner.
 *
 * Known limits, stated honestly: the glyph table is an upright sans-serif
 * approximation and the search does not rotate. A real photo taken at a steep
 * angle, or with heavy blur, can fail to read the text (a false negative).
 * That is the intended direction of error: a frame without the mark's
 * lettering must never verify.
 */

const GLYPH_ROWS = 7;

/** Bitmap glyphs, one row per string, '#' = ink. Lowercase have x-height. */
const GLYPHS: Record<string, readonly string[]> = {
  "1": ["..#", ".##", "..#", "..#", "..#", "..#", "..#"],
  "0": [".##.", "#..#", "#..#", "#..#", "#..#", "#..#", ".##."],
  c: ["....", "....", ".##.", "#...", "#...", "#...", ".##."],
  S: [".##.", "#..#", "#...", ".##.", "...#", "#..#", ".##."],
  G: [".##.", "#..#", "#...", "#.##", "#..#", "#..#", ".##."],
  R: ["###.", "#..#", "#..#", "###.", "#.#.", "#..#", "#..#"],
  E: ["####", "#...", "#...", "###.", "#...", "#...", "####"],
  T: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
  U: ["#..#", "#..#", "#..#", "#..#", "#..#", "#..#", ".##."],
  N: ["#..#", "##.#", "##.#", "#.##", "#.##", "#..#", "#..#"],
  e: ["....", "....", ".##.", "#..#", "####", "#...", ".##."],
  t: [".#.", "###", ".#.", ".#.", ".#.", ".#.", ".#."],
  u: ["....", "....", "#..#", "#..#", "#..#", "#..#", ".##."],
  r: ["...", "...", "#.#", "##.", "#..", "#..", "#.."],
  n: ["....", "....", "#.##", "##.#", "#..#", "#..#", "#..#"],
  " ": ["..", "..", "..", "..", "..", "..", ".."],
};

/** Tokens the matcher looks for inside a candidate circular region. */
export const MARK_TEXT_TOKENS = ["10c", "SG", "RETURN", "Return"] as const;

/**
 * Verification rules: a match is the mark's own text when the token is read
 * (either "10c", or both "SG" and "RETURN"/"Return").
 */
export function isVerifiedTokenSet(tokens: readonly string[]): boolean {
  const has = (t: string) => tokens.includes(t);
  if (has("10c")) return true;
  return has("SG") && (has("RETURN") || has("Return"));
}

/**
 * Base 7-row bitmap for a token as strings of '#'/'.' — exported so tests and
 * the negative-control script can render a synthetic positive using the same
 * glyph table the matcher reads (clearly labelled synthetic, not a photo).
 */
export function tokenBitmap(token: string): string[] {
  const rows: string[] = new Array(GLYPH_ROWS).fill("");
  for (const ch of token) {
    const glyph = GLYPHS[ch];
    if (!glyph) throw new Error(`tokenBitmap: no glyph for ${JSON.stringify(ch)}`);
    for (let r = 0; r < GLYPH_ROWS; r++) rows[r] += glyph[r] + ".";
  }
  return rows;
}

export interface MarkTextCircle {
  x: number;
  y: number;
  radius: number;
}

export interface ReadMarkTextResult {
  /** True only when the mark's own lettering was read inside the circle. */
  verified: boolean;
  /** Tokens actually matched, e.g. ["10c", "SG", "Return"]. */
  tokens: string[];
  /** Best template-match score 0..1 across matched tokens (0 when none). */
  score: number;
  /** Bounding box of the best token match, in full-frame coordinates. */
  region?: { x: number; y: number; width: number; height: number };
}

/** Minimum glyph height (px) the matcher will try — below 7 rows the 5x7 glyph table can't resolve. */
export const MIN_GLYPH_HEIGHT = 7;

/** Per-token match thresholds (calibrated on the negative-control suite + synthetic positive). */
export const MIN_TOKEN_RECALL = 0.72;
export const MIN_TOKEN_PRECISION = 0.72;
export const MIN_TOKEN_F1 = 0.72;
export const MIN_BACKGROUND_PURITY = 0.5;
export const MIN_TOKEN_COMBINED = 0.55;

/** Margin (px) around a token box that must stay mostly light. */
export const QUIET_ZONE_PX = 2;

/** Maximum dark-pixel fraction allowed in that margin. */
export const MAX_QUIET_ZONE_INK = 0.12;

/** Maximum fraction of the template's non-ink pixels (holes included) that may be dark. */
export const MAX_BG_DARK_FRACTION = 0.25;

/** Minimum grayscale difference (0-255) between mean background and mean ink pixels. */
export const MIN_INK_GRAY_CONTRAST = 60;

/**
 * Maximum ratio of frame ink to template ink inside a placement box. Crisp
 * print is ~1; blur and anti-aliasing widen strokes a little; dense screens of
 * ink (noise, checkerboard, barcode) blow far past this.
 */
export const MAX_INK_RATIO = 2.4;

interface Template {
  token: string;
  height: number;
  width: number;
  /** Ink pixel offsets [x,y,...] relative to placement origin. */
  ink: Int16Array;
  inkCount: number;
  /** Chebyshev-dilated ink footprint offsets [x,y,...] (clipped to box). */
  dil: Int16Array;
  /**
   * Background probe offsets: box pixels at Chebyshev distance >= 2 from any
   * ink pixel. A real text placement leaves these light; dense patterns
   * (noise, checkerboard, barcode) ink them over.
   */
  bg: Int16Array;
  /** Every non-ink pixel in the box — includes glyph holes (the '0' centre). */
  bgAll: Int16Array;
}

const templateCache = new Map<string, Template>();

function buildTemplate(token: string, height: number): Template {
  const key = `${token}@${height}`;
  const cached = templateCache.get(key);
  if (cached) return cached;

  const base = tokenBitmap(token);
  const baseH = base.length;
  const baseW = base[0].length;
  const width = Math.max(1, Math.round((baseW * height) / baseH));

  const inkList: number[] = [];
  const inkSet = new Set<number>();
  for (let y = 0; y < height; y++) {
    const sy = Math.min(baseH - 1, Math.floor((y * baseH) / height));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(baseW - 1, Math.floor((x * baseW) / width));
      if (base[sy][sx] === "#") {
        inkList.push(x, y);
        inkSet.add(y * width + x);
      }
    }
  }

  const ink = Int16Array.from(inkList);
  const inkCount = inkList.length / 2;

  // Dilated footprint (Chebyshev dilation by 1) clipped to the template box.
  const seen = new Set<number>();
  const dilList: number[] = [];
  for (let k = 0; k < ink.length; k += 2) {
    const ix = ink[k];
    const iy = ink[k + 1];
    for (let dy = -1; dy <= 1; dy++) {
      const ny = iy + dy;
      if (ny < 0 || ny >= height) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = ix + dx;
        if (nx < 0 || nx >= width) continue;
        const id = ny * width + nx;
        if (!seen.has(id)) {
          seen.add(id);
          dilList.push(nx, ny);
        }
      }
    }
  }

  // Background probes: box pixels outside the 1px-dilated ink footprint.
  // darkDil extends frame ink by 1px, so a placement whose frame really is
  // this text leaves these pixels light.
  const bgList: number[] = [];
  const bgAllList: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const id = y * width + x;
      if (!seen.has(id)) bgList.push(x, y);
      if (!inkSet.has(id)) bgAllList.push(x, y);
    }
  }

  const tpl: Template = {
    token,
    height,
    width,
    ink,
    inkCount,
    dil: Int16Array.from(dilList),
    bg: Int16Array.from(bgList),
    bgAll: Int16Array.from(bgAllList),
  };
  templateCache.set(key, tpl);
  return tpl;
}

/**
 * Read the deposit mark's lettering inside a candidate circular region.
 *
 * `gray` is the full frame's grayscale (width*height). Only pixels inside the
 * circle (plus a 5% margin) are considered — brand text outside a roundel
 * cannot verify the mark.
 */
export interface MarkTextDiagnostic {
  token: string;
  height: number;
  f1: number;
  recall: number;
  precision: number;
  bgPurity: number;
}

export function readMarkText(
  gray: Uint8Array,
  width: number,
  height: number,
  circle: MarkTextCircle,
  deadline?: number,
  diagnostics?: MarkTextDiagnostic[],
): ReadMarkTextResult {
  const none: ReadMarkTextResult = { verified: false, tokens: [], score: 0 };

  const r = circle.radius;
  if (r < 4) return none;

  const half = Math.round(r * 1.02) + 1;
  const x0 = Math.max(0, Math.round(circle.x) - half);
  const y0 = Math.max(0, Math.round(circle.y) - half);
  const x1 = Math.min(width - 1, Math.round(circle.x) + half);
  const y1 = Math.min(height - 1, Math.round(circle.y) + half);
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;
  if (cw < 12 || ch < 12) return none;

  // --- Adaptive binarisation of the crop (dark ink on lighter background) ---
  // Local mean over a 9x9 window: robust to gradients and uneven lighting.
  const grayCrop = new Uint8Array(cw * ch);
  for (let y = 0; y < ch; y++) {
    const src = (y0 + y) * width + x0;
    grayCrop.set(gray.subarray(src, src + cw), y * cw);
  }
  const meanIntegral = buildGrayIntegral(grayCrop, cw, ch);
  const dark = new Uint8Array(cw * ch);
  const ccx = circle.x - x0;
  const ccy = circle.y - y0;
  const circleLimit = r * 1.05;
  const circleLimit2 = circleLimit * circleLimit;
  const win = 4;
  for (let y = 0; y < ch; y++) {
    const wy0 = Math.max(0, y - win);
    const wy1 = Math.min(ch, y + win + 1);
    for (let x = 0; x < cw; x++) {
      const dx = x - ccx;
      const dy = y - ccy;
      if (dx * dx + dy * dy > circleLimit2) continue;
      const wx0 = Math.max(0, x - win);
      const wx1 = Math.min(cw, x + win + 1);
      const sum = rectSumGray(meanIntegral, cw + 1, wx0, wy0, wx1, wy1);
      const mean = sum / ((wx1 - wx0) * (wy1 - wy0));
      const v = grayCrop[y * cw + x];
      if (v < mean - 10 && v < 200) dark[y * cw + x] = 1;
    }
  }

  // Dilated dark mask (3x3) so ±1px stroke-width / blur differences match.
  const darkDil = new Uint8Array(cw * ch);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      if (!dark[y * cw + x]) continue;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= ch) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= cw) continue;
          darkDil[ny * cw + nx] = 1;
        }
      }
    }
  }
  const darkIntegral = buildDarkIntegral(dark, cw, ch);

  // --- Glyph heights to try, derived from the candidate circle radius ---
  const heights = new Set<number>();
  for (const mult of [0.24, 0.32, 0.44, 0.56]) {
    heights.add(Math.round(r * mult));
  }
  heights.add(MIN_GLYPH_HEIGHT);
  heights.add(MIN_GLYPH_HEIGHT + 2);
  const ghList = [...heights]
    .filter((h) => h >= MIN_GLYPH_HEIGHT && h <= Math.round(r * 0.75))
    .sort((a, b) => a - b);

  const matched: string[] = [];
  let bestScore = 0;
  let bestRegion: ReadMarkTextResult["region"];

  for (const token of MARK_TEXT_TOKENS) {
    let tokenBest = 0;
    let tokenBestRegion: ReadMarkTextResult["region"];
    for (const gh of ghList) {
      if (deadline !== undefined && performance.now() > deadline) break;
      const tpl = buildTemplate(token, gh);
      if (tpl.width + 1 > cw || tpl.height + 1 > ch) continue;
      const hit = scanTemplate(
        tpl,
        grayCrop,
        dark,
        darkDil,
        darkIntegral,
        cw,
        ch,
        deadline,
      );
      if (diagnostics) {
        diagnostics.push({
          token,
          height: gh,
          f1: hit ? hit.f1 : 0,
          recall: hit ? hit.recall : 0,
          precision: hit ? hit.precision : 0,
          bgPurity: hit ? hit.bgPurity : 0,
        });
      }
      if (hit && hit.f1 > tokenBest) {
        tokenBest = hit.f1;
        tokenBestRegion = {
          x: x0 + hit.px,
          y: y0 + hit.py,
          width: tpl.width,
          height: tpl.height,
        };
      }
    }
    if (tokenBest >= MIN_TOKEN_F1) {
      matched.push(token);
      if (tokenBest > bestScore) {
        bestScore = tokenBest;
        bestRegion = tokenBestRegion;
      }
    }
  }

  const verified = isVerifiedTokenSet(matched);
  if (!verified) {
    return { verified: false, tokens: matched, score: bestScore, region: bestRegion };
  }
  return { verified: true, tokens: matched, score: bestScore, region: bestRegion };
}

interface TemplateHit {
  px: number;
  py: number;
  /** Combined score f1 * bgPurity (the value used for ranking). */
  f1: number;
  recall: number;
  precision: number;
  bgPurity: number;
}

function scanTemplate(
  tpl: Template,
  grayCrop: Uint8Array,
  dark: Uint8Array,
  darkDil: Uint8Array,
  darkIntegral: Float64Array,
  cw: number,
  ch: number,
  deadline?: number,
): TemplateHit | null {
  const maxPx = cw - tpl.width;
  const maxPy = ch - tpl.height;
  if (maxPx < 0 || maxPy < 0) return null;

  const minRecall = MIN_TOKEN_RECALL;
  const minPrecision = MIN_TOKEN_PRECISION;
  const minBgPurity = MIN_BACKGROUND_PURITY;
  const minInkForBail = Math.floor(tpl.inkCount * minRecall);
  const ink = tpl.ink;
  const inkCount = tpl.inkCount;
  const dil = tpl.dil;

  let best: TemplateHit | null = null;

  for (let py = 0; py <= maxPy; py++) {
    if ((py & 7) === 0 && deadline !== undefined && performance.now() > deadline) break;
    for (let px = 0; px <= maxPx; px++) {
      // Recall: template ink pixels that land on (dilated) frame ink.
      // Bail out early when the remaining ink cannot reach the threshold.
      let recallHits = 0;
      let remaining = inkCount;
      for (let k = 0; k < ink.length; k += 2) {
        const fx = px + ink[k];
        const fy = py + ink[k + 1];
        recallHits += darkDil[fy * cw + fx];
        remaining--;
        if (recallHits + remaining < minInkForBail) break;
      }
      if (recallHits < minInkForBail) continue;
      const recall = recallHits / inkCount;

      // Quiet zone: the margin around the token box must be mostly light.
      // Printed lettering sits on a clear panel; barcodes, checkerboards,
      // stripes and photo texture keep inking the margin around any box that
      // happens to align with them. O(1) via the dark integral image.
      const band = QUIET_ZONE_PX;
      const bx0 = Math.max(0, px - band);
      const by0 = Math.max(0, py - band);
      const bx1 = Math.min(cw, px + tpl.width + band);
      const by1 = Math.min(ch, py + tpl.height + band);
      const boxArea = tpl.width * tpl.height;
      const bandArea = (bx1 - bx0) * (by1 - by0) - boxArea;
      if (bandArea < 8) continue;
      const bboxInk = rectSumGray(darkIntegral, cw + 1, px, py, px + tpl.width, py + tpl.height);
      const bandInk =
        rectSumGray(darkIntegral, cw + 1, bx0, by0, bx1, by1) - bboxInk;
      if (bandInk / bandArea > MAX_QUIET_ZONE_INK) continue;

      // Background purity: probe pixels outside the template's own 1px ink
      // halo must stay light. Dense patterns (noise, checkerboard, barcode,
      // photo texture) ink them over, which is what separates them from text.
      let darkOnBg = 0;
      const bg = tpl.bg;
      const bgCount = bg.length / 2;
      const maxDarkBg = Math.floor(bgCount * (1 - minBgPurity));
      for (let k = 0; k < bg.length; k += 2) {
        darkOnBg += darkDil[(py + bg[k + 1]) * cw + px + bg[k]];
        if (darkOnBg > maxDarkBg) break;
      }
      const bgPurity = bgCount > 0 ? 1 - darkOnBg / bgCount : 0;
      if (bgPurity < minBgPurity) continue;

      // Glyph-shape consistency: the template's non-ink pixels — including
      // the holes inside '0', 'R', 'e' and the gaps between strokes — must
      // stay light in the un-dilated frame. A thin arc, stripe or bar that
      // merely crosses the box inks holes and interior background alike.
      const bgAll = tpl.bgAll;
      const bgAllCount = bgAll.length / 2;
      const maxBgAllDark = Math.floor(bgAllCount * MAX_BG_DARK_FRACTION);
      let bgAllDark = 0;
      for (let k = 0; k < bgAll.length; k += 2) {
        bgAllDark += dark[(py + bgAll[k + 1]) * cw + px + bgAll[k]];
        if (bgAllDark > maxBgAllDark) break;
      }
      if (bgAllDark > maxBgAllDark) continue;

      // Grayscale contrast: the lettering must actually be darker than the
      // panel it sits on (measured on the raw pixels, not the binary mask).
      // Noise, gradients and mid-grey texture sit near zero contrast.
      let inkGray = 0;
      const grayInkBase = py * cw + px;
      for (let k = 0; k < ink.length; k += 2) {
        inkGray += grayCrop[grayInkBase + ink[k + 1] * cw + ink[k]];
      }
      const inkMean = inkGray / inkCount;
      let bgGray = 0;
      for (let k = 0; k < bgAll.length; k += 2) {
        bgGray += grayCrop[grayInkBase + bgAll[k + 1] * cw + bgAll[k]];
      }
      const bgMean = bgGray / bgAllCount;
      const contrast = bgMean - inkMean;
      if (contrast < MIN_INK_GRAY_CONTRAST) continue;

      // Precision: frame ink inside the template box that the (dilated)
      // template cannot explain. Counts frame ink, not template ink, so a
      // dense pattern (barcode, checkerboard, noise) is penalised, not
      // rewarded.
      if (bboxInk <= 0) continue;
      // Density gate: real lettering at this size cannot carry several times
      // the template's own ink — dense screens of dark pixels fail here.
      if (bboxInk > inkCount * MAX_INK_RATIO + 4) continue;
      let covered = 0;
      for (let k = 0; k < dil.length; k += 2) {
        const fx = px + dil[k];
        const fy = py + dil[k + 1];
        covered += dark[fy * cw + fx];
      }
      const precision = covered / bboxInk;
      if (precision < minPrecision) continue;

      const f1 = (2 * recall * precision) / (recall + precision);
      const combined = f1 * bgPurity;
      if (combined >= MIN_TOKEN_COMBINED && (!best || combined > best.f1)) {
        best = { px, py, f1: combined, recall, precision, bgPurity };
      }
    }
  }
  return best;
}

function buildGrayIntegral(values: Uint8Array, w: number, h: number): Float64Array {
  const iw = w + 1;
  const out = new Float64Array(iw * (h + 1));
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    const base = y * w;
    const prev = y * iw;
    const cur = (y + 1) * iw;
    for (let x = 0; x < w; x++) {
      rowSum += values[base + x];
      out[cur + x + 1] = out[prev + x + 1] + rowSum;
    }
  }
  return out;
}

function buildDarkIntegral(values: Uint8Array, w: number, h: number): Float64Array {
  return buildGrayIntegral(values, w, h);
}

/** Half-open rectangle sum [x0,x1) x [y0,y1) over an integral image. */
function rectSumGray(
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
