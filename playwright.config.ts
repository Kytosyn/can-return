import { defineConfig } from "@playwright/test";
import { BASE_URL, PORT } from "./e2e/helpers/config";

/**
 * Playwright config — headless-browser checks of Can Return? on a phone viewport.
 *
 * The suite runs against the production build served by `vite preview`
 * (`npm run build && playwright test`, i.e. `npm run test:e2e`). It covers the
 * flows the app is for: manual entry -> verdict, registry import, the nearby
 * list + postal search + Leaflet/CARTO map, offline snapshot fallback, the RVM
 * report form -> /api/reports, and the live scanner (barcode + SG Return 10c
 * mark) driven by Chromium's fake camera fed with generated Y4M frames.
 *
 * External network is stubbed per test (CARTO tiles, /api/reports, the Google
 * MobileNet model download) so the suite is deterministic and offline-safe.
 */
export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL: BASE_URL,
    locale: "en-US",
    // Phone viewport (iPhone 14 class): the app's primary form factor.
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    // The PWA service worker precaches assets; block it so every test talks to
    // the preview server and route stubs (offline fallback) behave predictably.
    serviceWorkers: "block",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  webServer: {
    command: `npm run preview -- --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
