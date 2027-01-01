/** @type {import('tailwindcss').Config} */

// Every colour in the app resolves through a CSS variable generated into
// src/theme-vars.css (`npm run gen:theme-vars`). That is what makes the same
// utility class follow the device colour scheme: :root is dark, and
// @media (prefers-color-scheme: light) swaps the variables. There are no
// `dark:` variants and no manual theme toggle (Eddy, 30 Dec 2026: follow the
// device setting; dark stays the default when the device expresses none).
const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const scale = (name) =>
  Object.fromEntries(SHADES.map((s) => [s, `rgb(var(--c-${name}-${s}) / <alpha-value>)`]));

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        gray: scale("gray"),
        brand: scale("brand"),
        amber: scale("amber"),
        red: scale("red"),
        green: scale("green"),
        blue: scale("blue"),
        // Semantic colours (src/theme-vars.css): strong foreground on themed
        // surfaces, de-emphasised text, control boundaries, focus ring.
        ink: "rgb(var(--c-ink) / <alpha-value>)",
        muted: "rgb(var(--c-muted) / <alpha-value>)",
        control: "rgb(var(--c-control) / <alpha-value>)",
        focus: "rgb(var(--c-focus) / <alpha-value>)",
      },
    },
  },
  plugins: [],
};
