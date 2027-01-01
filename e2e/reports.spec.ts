import { test, expect, type Page } from "@playwright/test";
import { stubNetwork } from "./helpers/network";
import { snapshot } from "./helpers/snapshot";

/**
 * RVM issue report form → local save, and the opt-in upload to /api/reports.
 *
 * Submitting a report always saves it on the device. Uploading is a separate,
 * explicit step: Share reports must be on (default OFF) and the user must tap
 * "Send anonymously". The API itself is exercised for real by
 * api/reports.test.ts and `npm run check:reports-api`; here the request payload
 * and the UI states around it are what's checked.
 */
const FIRST_MACHINE = snapshot().locations[0];

async function openReportForm(page: Page) {
  await page.goto("/nearby");
  await expect(page.getByText(`${snapshot().locations.length} return points found`)).toBeVisible();
  // The per-card button's accessible name is "Report an issue at <machine>"
  // (aria-label); the visible label is "⚠️ Report" (WCAG 2.5.3 label-in-name:
  // the accessible name contains the visible label).
  await page.getByRole("button", { name: /^Report an issue at / }).first().click();
  await expect(page.getByText("Report an issue", { exact: true })).toBeVisible();
  await expect(page.getByText(FIRST_MACHINE.name, { exact: true }).first()).toBeVisible();
}

async function fillAndSubmit(page: Page, description: string) {
  await page.getByRole("button", { name: /Machine Full/ }).click();
  await page.getByPlaceholder("Additional details (optional)").fill(description);
  await page.getByRole("button", { name: "Submit Report" }).click();
  await expect(page.getByText("Report saved on this device")).toBeVisible();
}

async function enableShareReports(page: Page) {
  await page.goto("/settings");
  const toggle = page.getByRole("switch", { name: "Share reports" });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText(/^On — after you submit a report/)).toBeVisible();
}

test.describe("RVM report form", () => {
  test("saves the report on the device only while Share reports is off (nothing is uploaded)", async ({ page }) => {
    const log = await stubNetwork(page);
    await openReportForm(page);
    await fillAndSubmit(page, "E2E: coin slot jammed");

    await expect(
      page.getByText(/Saved on this device only — nothing was uploaded/),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Send anonymously" })).toHaveCount(0);
    expect(log.apiPosts).toHaveLength(0);

    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByText("Report saved on this device")).toHaveCount(0);
  });

  test("after opting in, Send anonymously POSTs only the report fields and confirms the share", async ({ page }) => {
    const log = await stubNetwork(page);
    await enableShareReports(page);
    await openReportForm(page);
    await fillAndSubmit(page, "E2E share check");

    // Nothing is sent until the explicit confirmation tap.
    await expect(page.getByRole("button", { name: "Send anonymously" })).toBeVisible();
    expect(log.apiPosts).toHaveLength(0);

    await page.getByRole("button", { name: "Send anonymously" }).click();
    await expect(page.getByText("Report shared anonymously")).toBeVisible();

    expect(log.apiPosts).toHaveLength(1);
    const posted = log.apiPosts[0].json as Record<string, unknown>;
    expect(posted.issue).toBe("full");
    expect(posted.description).toBe("E2E share check");
    expect(String(posted.rvmId)).toBe(String(FIRST_MACHINE.id));
    // id and createdAt are assigned server-side; the client must not send them.
    expect(posted).not.toHaveProperty("id");
    expect(posted).not.toHaveProperty("createdAt");

    // The panel closes itself shortly after a successful share.
    await expect(page.getByText("Report shared anonymously")).toHaveCount(0, { timeout: 8000 });
  });

  test("a failed upload keeps the report on the device and says nothing was lost", async ({ page }) => {
    const log = await stubNetwork(page, {
      onPost: () => ({ status: 500, body: { error: "storage unavailable" } }),
    });
    await enableShareReports(page);
    await openReportForm(page);
    await fillAndSubmit(page, "E2E failed upload");

    await page.getByRole("button", { name: "Send anonymously" }).click();
    await expect(
      page.getByText(/Could not reach the server\. Nothing was lost — this report stays on your device\./),
    ).toBeVisible();
    expect(log.apiPosts).toHaveLength(1);
    await expect(page.getByText("Report saved on this device")).toBeVisible();
  });

  test("a rate-limited upload explains the wait and keeps the report", async ({ page }) => {
    const log = await stubNetwork(page, {
      onPost: () => ({ status: 429, body: { error: "rate limited" } }),
    });
    await enableShareReports(page);
    await openReportForm(page);
    await fillAndSubmit(page, "E2E rate limited");

    await page.getByRole("button", { name: "Send anonymously" }).click();
    await expect(
      page.getByText(/Too many reports right now\. Try again in a few minutes — this report stays on your device\./),
    ).toBeVisible();
    expect(log.apiPosts).toHaveLength(1);
  });
});
