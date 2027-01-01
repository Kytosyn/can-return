import { chromium, test, expect } from "@playwright/test";
import { BASE_URL } from "./helpers/config";
import {
  MEDIA,
  ELIGIBLE_BARCODE,
  UNKNOWN_BARCODE,
  ensureMedia,
  fakeCameraArgs,
  type MediaName,
} from "./helpers/media";
import { stubNetwork } from "./helpers/network";

/**
 * Live scanner in a real Chromium camera path.
 *
 * Chromium's fake camera is fed a Y4M frame (helpers/media.ts) instead of a
 * webcam, so the app runs its actual detection loop:
 *  - `UnifiedScanner` polls the barcode detector (the zxing-wasm polyfill on
 *    desktop Chromium, which has no native BarcodeDetector) every 200 ms and
 *    the SG Return 10c mark template match every 1.5 s;
 *  - a barcode becomes a verdict card; a visual mark match only ever appears in
 *    the live overlay and must never produce a verdict.
 *
 * Each test launches its own browser because `--use-file-for-fake-video-capture`
 * is a launch flag.
 */
const ELIGIBLE_PRODUCT = "100PLUS Isotonic Bottle Drink - Active (Non-Carbonated) 500ml";
const VERDICT_HEADING = /^(Eligible for 10¢ deposit|Not eligible|Uncertain — check the Deposit Mark)$/;

let media: Record<MediaName, string>;
test.beforeAll(() => {
  media = ensureMedia();
});

async function openScanner(name: MediaName) {
  const browser = await chromium.launch({ args: fakeCameraArgs(media[name]) });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: "en-US",
    serviceWorkers: "block",
  });
  const page = await context.newPage();
  await stubNetwork(page);
  await page.goto(`${BASE_URL}/`);
  await page.getByRole("button", { name: "Start Scanning" }).click();
  return { browser, page };
}

test.describe("live scanner (fake camera)", () => {
  test("scans a listed product's barcode and shows the eligible verdict", async () => {
    const { browser, page } = await openScanner("scanEligible");
    try {
      await expect(page.getByRole("heading", { name: "Eligible for 10¢ deposit" })).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.getByText(ELIGIBLE_BARCODE, { exact: true })).toBeVisible();
      await expect(page.getByText(ELIGIBLE_PRODUCT, { exact: true })).toBeVisible();

      // Scan Again clears the verdict and returns to the scanner.
      await page.getByRole("button", { name: "Scan Again" }).click();
      await expect(page.getByRole("button", { name: "Start Scanning" })).toBeVisible();
    } finally {
      await browser.close();
    }
  });

  test("scans an unlisted product and stays uncertain (never not eligible)", async () => {
    const { browser, page } = await openScanner("scanUnknown");
    try {
      await expect(
        page.getByRole("heading", { name: "Uncertain — check the Deposit Mark" }),
      ).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText(UNKNOWN_BARCODE, { exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Not eligible" })).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Eligible for 10¢ deposit" })).toHaveCount(0);
    } finally {
      await browser.close();
    }
  });

  test("matches the SG Return 10c mark on a bottle label in the live overlay and never turns it into a verdict", async () => {
    const { browser, page } = await openScanner("markPositive");
    try {
      await expect(page.getByText("Mark matched", { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText("10c Mark").first()).toBeVisible();
      await expect(page.getByText(/template match/i).first()).toBeVisible();
      await expect(page.getByText(/Visual template match only/).first()).toBeVisible();
      // The frame has no barcode, so no verdict card may appear.
      await expect(page.getByRole("heading", { name: VERDICT_HEADING })).toHaveCount(0);
    } finally {
      await browser.close();
    }
  });

  test("reports 'Not seen' for a plain barcode label without the mark (no false positive)", async () => {
    const { browser, page } = await openScanner("markNegative");
    try {
      await expect(page.getByText("Not seen", { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText("Mark matched", { exact: true })).toHaveCount(0);
      await expect(page.getByRole("heading", { name: VERDICT_HEADING })).toHaveCount(0);
    } finally {
      await browser.close();
    }
  });
});
