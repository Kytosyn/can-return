import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Contrast gate for the theme colour layer (src/theme-vars.css).
 *
 * The app has one palette, expressed as CSS variables: :root holds the dark
 * values and @media (prefers-color-scheme: light) swaps them (Eddy,
 * 30 Dec 2026: follow the device setting, dark is the default). That makes it
 * easy to break contrast in only one of the two themes, which no browser check
 * would catch in the other, so every foreground/background pair the components
 * actually use is asserted here in BOTH themes.
 *
 * WCAG 2.2: 4.5:1 for body text; 3:1 for control boundaries and focus rings
 * (1.4.11 non-text contrast). `src/theme-vars.css` is generated — a stale copy
 * is caught by `npm run check:theme-vars` in CI.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CSS = fs.readFileSync(path.resolve(HERE, "..", "theme-vars.css"), "utf8");

type Vars = Record<string, [number, number, number]>;

/** Parse `--c-<name>: R G B;` declarations of the dark (:root) and light (@media) blocks. */
function parseThemes(css: string): { dark: Vars; light: Vars } {
  const lightStart = css.indexOf("@media (prefers-color-scheme: light) {");
  if (lightStart < 0) throw new Error("no prefers-color-scheme: light block in theme-vars.css");
  const blocks: Record<"dark" | "light", string> = {
    dark: css.slice(0, lightStart),
    light: css.slice(lightStart),
  };
  const out = { dark: {}, light: {} } as { dark: Vars; light: Vars };
  for (const theme of ["dark", "light"] as const) {
    const re = /--c-([a-z0-9-]+):\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3});/g;
    for (const m of blocks[theme].matchAll(re)) {
      out[theme][m[1]] = [Number(m[2]), Number(m[3]), Number(m[4])];
    }
  }
  return out;
}

const { dark, light } = parseThemes(CSS);

function luminance([r, g, b]: [number, number, number]): number {
  const lin = (v: number) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}

function contrast(fg: [number, number, number], bg: [number, number, number]): number {
  const a = luminance(fg);
  const b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const WHITE: [number, number, number] = [255, 255, 255];

/** [foreground, background, minimum, where it is used] */
const TEXT_PAIRS: [string, string, number, string][] = [
  ["ink", "gray-950", 4.5, "page headings on the canvas"],
  ["ink", "gray-900", 4.5, "card headings"],
  ["ink", "gray-800", 4.5, "chip/segment labels (selected tab, report chip)"],
  ["muted", "gray-950", 4.5, "captions and attribution on the canvas"],
  ["muted", "gray-900", 4.5, "captions on cards"],
  ["muted", "gray-800", 4.5, "hints inside chips"],
  ["gray-400", "gray-950", 4.5, "secondary body text on the canvas"],
  ["gray-400", "gray-900", 4.5, "secondary body text on cards"],
  ["gray-400", "gray-800", 4.5, "secondary text inside chips"],
  ["gray-300", "gray-800", 4.5, "list rows, unselected language buttons"],
  ["brand-400", "gray-900", 4.5, "secondary button label, 404 numeral"],
  ["brand-400", "gray-800", 4.5, "secondary button label on its fill"],
  ["red-400", "gray-950", 4.5, "error text"],
  ["green-400", "gray-950", 4.5, "success text"],
  ["amber-400", "gray-950", 4.5, "stale-snapshot warning"],
  ["amber-300", "amber-950", 4.5, "experimental / uncertain panels"],
  ["amber-200", "amber-950", 4.5, "uncertain verdict body"],
  ["amber-300", "amber-900", 4.5, "Full status badge"],
  ["green-200", "green-900", 4.5, "eligible live-overlay chip"],
  ["green-300", "green-900", 4.5, "Online status badge, active status dot"],
  ["red-200", "red-900", 4.5, "not-eligible live-overlay chip"],
  ["red-300", "red-900", 4.5, "Error status badge"],
  ["blue-300", "blue-950", 4.5, "location-permission panel, redeem steps"],
  ["blue-400", "blue-950", 4.5, "location-permission detail line"],
  ["gray-950", "brand-500", 4.5, "404 page call-to-action label"],
];

/** Non-text boundaries: WCAG 1.4.11 asks for 3:1. */
const CONTROL_PAIRS: [string, string, number, string][] = [
  ["control", "gray-900", 3, "input / button boundary on a card"],
  ["control", "gray-950", 3, "input / button boundary on the canvas"],
  ["control", "gray-800", 3, "button boundary on a filled chip"],
  ["focus", "gray-950", 3, "focus ring on the canvas"],
  ["focus", "gray-900", 3, "focus ring on a card"],
];

describe("theme colour layer", () => {
  it("defines every family shade and the semantic colours in both themes", () => {
    const families = ["gray", "brand", "amber", "red", "green", "blue"];
    const shades = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
    for (const theme of ["dark", "light"] as const) {
      const vars = theme === "dark" ? dark : light;
      for (const family of families) {
        for (const shade of shades) {
          expect(vars[`${family}-${shade}`], `${theme} --c-${family}-${shade}`).toBeDefined();
        }
      }
      for (const name of ["ink", "muted", "control", "focus"]) {
        expect(vars[name], `${theme} --c-${name}`).toBeDefined();
      }
    }
  });

  it("light is a distinct palette (the media query really swaps the values)", () => {
    expect(light["gray-950"]).not.toEqual(dark["gray-950"]);
    expect(light.ink).not.toEqual(dark.ink);
    // Canvas is light, ink is dark; the reverse in the default (dark) theme.
    expect(luminance(light["gray-950"])).toBeGreaterThan(luminance(dark["gray-950"]));
    expect(luminance(light.ink)).toBeLessThan(luminance(dark.ink));
  });

  describe.each(["dark", "light"] as const)("%s theme", (theme) => {
    const vars = theme === "dark" ? dark : light;

    it.each(TEXT_PAIRS)("%s on %s >= %s:1 (%s)", (fg, bg, min, where) => {
      const ratio = contrast(vars[fg], vars[bg]);
      expect(ratio, `${fg} on ${bg} (${where}): ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(min);
    });

    it.each(CONTROL_PAIRS)("%s on %s >= %s:1 (%s)", (fg, bg, min, where) => {
      const ratio = contrast(vars[fg], vars[bg]);
      expect(ratio, `${fg} on ${bg} (${where}): ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(min);
    });

    it("white text on the solid brand-600 primary button >= 4.5:1", () => {
      const ratio = contrast(WHITE, vars["brand-600"]);
      expect(ratio, `white on brand-600: ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
    });

    it("white text on the solid red-600 danger button >= 4.5:1", () => {
      const ratio = contrast(WHITE, vars["red-600"]);
      expect(ratio, `white on red-600: ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
    });
  });
});
