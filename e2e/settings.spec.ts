import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { REPO_ROOT, UNKNOWN_BARCODE } from "./helpers/media";
import { stubNetwork } from "./helpers/network";

/**
 * Settings: the shipped starter registry panel, registry file import
 * (accept + refuse), language switching and local-data deletion.
 */
const shipped = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "public", "bcrs-products.json"), "utf8"),
) as { version: number; entries: unknown[] };

function jsonFile(value: unknown, name = "registry.json") {
  return { name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(value)) };
}

/** The registry summary line under "Eligibility registry" (exact, so the import status can't match). */
function registrySummary(page: Page, count: number, version: number) {
  return page.getByText(`${count} products · Version ${version}`, { exact: true });
}

const glassRegistry = {
  version: 2,
  source: "e2e test registry",
  entries: [
    {
      barcode: UNKNOWN_BARCODE,
      material: "glass",
      volumeMl: 330,
      hasDepositMark: true,
      productName: "E2E glass bottle",
      producer: "E2E",
      sourceUrl: "https://example.com/e2e-glass",
      checkedAt: "2027-01-01",
    },
  ],
};

test.describe("Settings", () => {
  test.beforeEach(async ({ page }) => {
    await stubNetwork(page);
    await page.goto("/settings");
  });

  test("shows the bundled starter registry: entry count, version and source", async ({ page }) => {
    await expect(page.getByText("Local product registry installed")).toBeVisible();
    await expect(registrySummary(page, shipped.entries.length, shipped.version)).toBeVisible();
    await expect(page.getByText(/Source: curated starter list/)).toBeVisible();
  });

  test("importing a registry file with a glass container makes that barcode not eligible", async ({ page }) => {
    await page.locator("#registry-file-input").setInputFiles(jsonFile(glassRegistry));
    await expect(
      page.getByText(/Loaded 1 products from e2e test registry \(registry v2\)/),
    ).toBeVisible();
    await expect(registrySummary(page, 1, 2)).toBeVisible();

    // The imported registry answers the next scan: glass is a confirmed exclusion.
    await page.getByRole("link", { name: "Scan" }).click();
    await page.getByRole("button", { name: "Manual", exact: true }).click();
    await page.getByPlaceholder(/8888001234567/).fill(UNKNOWN_BARCODE);
    await page.getByRole("button", { name: "Check Eligibility" }).click();

    await expect(page.getByRole("heading", { name: "Not eligible" })).toBeVisible();
    await expect(page.getByText(/Container material \(glass\) is not covered by BCRS/)).toBeVisible();
    await expect(page.getByText("E2E glass bottle", { exact: true })).toBeVisible();
  });

  test("a registry file below version 2 is refused and the installed registry is untouched", async ({ page }) => {
    await page.locator("#registry-file-input").setInputFiles(
      jsonFile({ ...glassRegistry, version: 1 }),
    );
    await expect(
      page.getByText(/version 2 or higher is required\. Nothing was changed\./),
    ).toBeVisible();
    await expect(registrySummary(page, shipped.entries.length, shipped.version)).toBeVisible();
  });

  test("a file with no products is refused and the installed registry is untouched", async ({ page }) => {
    await page.locator("#registry-file-input").setInputFiles(
      jsonFile({ version: 2, source: "empty", entries: [] }),
    );
    await expect(
      page.getByText(/This file has no products — it is the empty seed registry\. Nothing was changed\./),
    ).toBeVisible();
    await expect(registrySummary(page, shipped.entries.length, shipped.version)).toBeVisible();
  });

  test("a file that is not JSON is refused and the installed registry is untouched", async ({ page }) => {
    await page.locator("#registry-file-input").setInputFiles({
      name: "broken.json",
      mimeType: "application/json",
      buffer: Buffer.from("{not json"),
    });
    await expect(page.getByText(/That file is not valid JSON, so nothing was changed\./)).toBeVisible();
    await expect(registrySummary(page, shipped.entries.length, shipped.version)).toBeVisible();
  });

  test("switching language relabels the UI and persists across reloads", async ({ page }) => {
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await page.getByRole("button", { name: /中文/ }).click();

    await expect(page.getByRole("heading", { name: "设置" })).toBeVisible();
    await expect(page.getByRole("link", { name: "附近" })).toBeVisible();

    // Language choice survives a reload (localStorage bcrs:lang).
    await page.reload();
    await expect(page.getByRole("heading", { name: "设置" })).toBeVisible();
    await expect(page.getByRole("link", { name: "扫描" })).toBeVisible();
  });

  test("Delete Local Data asks to confirm, then reports that local data is cleared", async ({ page }) => {
    await page.getByRole("button", { name: "Delete Local Data" }).click();
    await page.getByRole("button", { name: "Confirm Delete" }).click();
    await expect(page.getByText("All local data has been cleared.")).toBeVisible();
  });
});
