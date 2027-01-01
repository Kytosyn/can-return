import { test, expect } from "@playwright/test";
import { stubNetwork } from "./helpers/network";
import {
  ELIGIBLE_BARCODE,
  UNKNOWN_BARCODE,
  INVALID_CHECK_DIGIT_BARCODE,
} from "./helpers/media";

/**
 * Manual barcode entry → verdict card.
 *
 * The verdict matrix in the UI, checked against the shipped starter registry
 * (`public/bcrs-products.json`): a listed product is eligible, an unlisted but
 * valid barcode stays uncertain and points at the Deposit Mark (never "not
 * eligible"), and a mistyped check digit is reported as an invalid barcode.
 */
const ELIGIBLE_PRODUCT = "100PLUS Isotonic Bottle Drink - Active (Non-Carbonated) 500ml";

test.describe("manual barcode entry → verdict", () => {
  test.beforeEach(async ({ page }) => {
    await stubNetwork(page);
    await page.goto("/");
    await page.getByRole("button", { name: "Manual", exact: true }).click();
    await expect(page.getByPlaceholder(/8888001234567/)).toBeVisible();
  });

  test("a barcode on the starter registry shows the eligible verdict with its source", async ({ page }) => {
    await page.getByPlaceholder(/8888001234567/).fill(ELIGIBLE_BARCODE);
    await page.getByRole("button", { name: "Check Eligibility" }).click();

    await expect(page.getByRole("heading", { name: "Eligible for 10¢ deposit" })).toBeVisible();
    await expect(page.getByText(ELIGIBLE_PRODUCT, { exact: true })).toBeVisible();
    await expect(page.getByText(ELIGIBLE_BARCODE, { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "How to redeem your 10¢" })).toBeVisible();

    // Provenance line links to the retailer page the row was checked against.
    const source = page.getByRole("link", { name: /Source: fairprice\.com\.sg · checked 2027-01-01/ });
    await expect(source).toBeVisible();
    await expect(source).toHaveAttribute("href", /fairprice\.com\.sg\/product\//);

    // "Scan Again" returns to the entry form and clears the verdict.
    await page.getByRole("button", { name: "Scan Again" }).click();
    await expect(page.getByPlaceholder(/8888001234567/)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Eligible for 10¢ deposit" })).toHaveCount(0);
  });

  test("a valid barcode outside the registry stays uncertain and points at the Deposit Mark", async ({ page }) => {
    await page.getByPlaceholder(/8888001234567/).fill(UNKNOWN_BARCODE);
    await page.getByRole("button", { name: "Check Eligibility" }).click();

    await expect(page.getByRole("heading", { name: "Uncertain — check the Deposit Mark" })).toBeVisible();
    await expect(page.getByText(/not in the local product registry/)).toBeVisible();
    await expect(page.getByText(/Look for the circular 10¢ "SG Return" Deposit Mark/)).toBeVisible();
    // Never "not eligible" for an unknown barcode.
    await expect(page.getByRole("heading", { name: "Not eligible" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Eligible for 10¢ deposit" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Find Return Points" })).toBeVisible();
  });

  test("a mistyped check digit is reported as an invalid barcode, not as a verdict", async ({ page }) => {
    await page.getByPlaceholder(/8888001234567/).fill(INVALID_CHECK_DIGIT_BARCODE);
    await page.getByRole("button", { name: "Check Eligibility" }).click();

    await expect(page.getByRole("heading", { name: "Uncertain — check the Deposit Mark" })).toBeVisible();
    await expect(page.getByText(/doesn't look like a valid product barcode/)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Not eligible" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Eligible for 10¢ deposit" })).toHaveCount(0);
  });

  test("the check button stays disabled below 8 digits and pasted spaces are stripped", async ({ page }) => {
    const input = page.getByPlaceholder(/8888001234567/);
    const button = page.getByRole("button", { name: "Check Eligibility" });
    await expect(button).toBeDisabled();

    await input.fill("1234567");
    await expect(button).toBeDisabled();

    // Spaces are removed as you type, so a copied barcode still submits.
    await input.fill("8888 2007 1610 3");
    await expect(input).toHaveValue(ELIGIBLE_BARCODE);
    await expect(button).toBeEnabled();
    await button.click();
    await expect(page.getByRole("heading", { name: "Eligible for 10¢ deposit" })).toBeVisible();
  });

  test("Find Return Points from an uncertain verdict opens the Nearby screen", async ({ page }) => {
    await page.getByPlaceholder(/8888001234567/).fill(UNKNOWN_BARCODE);
    await page.getByRole("button", { name: "Check Eligibility" }).click();
    await page.getByRole("button", { name: "Find Return Points" }).click();

    await expect(page).toHaveURL(/\/nearby$/);
    await expect(page.getByRole("heading", { name: "Nearby Return Points" })).toBeVisible();
  });
});
