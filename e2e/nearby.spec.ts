import { test, expect } from "@playwright/test";
import { stubNetwork } from "./helpers/network";
import { clickAtCenter } from "./helpers/interactions";
import {
  snapshot,
  mappablePoints,
  postalWithExactMatch,
  postalWithSectorFallback,
} from "./helpers/snapshot";

/**
 * Nearby return points: the bundled snapshot (count, capture date, age, stale
 * note), the Leaflet/CARTO map, postal search (exact then 3-digit sector),
 * distance sorting with a granted location, and the honest load-failure state.
 *
 * Snapshot-only contract: the page must not call bts.bcrs.sg or any other live
 * return-point source — the stub logs any request to it as `forbidden`.
 */
const CARD = "h3"; // one <h3> per return-point card
const MARKER = ".leaflet-marker-icon";

test.describe("Nearby return points", () => {
  test("shows the snapshot count, capture date, stale note, map markers and CARTO tiles", async ({ page }) => {
    const log = await stubNetwork(page);
    await page.goto("/nearby");

    const total = snapshot().locations.length;
    const mappable = mappablePoints().length;

    await expect(page.getByText(`${total} return points found`)).toBeVisible();

    // The snapshot's own capture date (never "today") and its age.
    const date = page.getByTestId("snapshot-date");
    await expect(date).toContainText("Data from 31 Aug 2026");
    await expect(date).toContainText(/\d+ days? old/);
    await expect(
      page.getByRole("status").filter({ hasText: "bundled snapshot captured on" }),
    ).toBeVisible();

    // Leaflet map with one marker per mappable machine, tiles from CARTO.
    await expect(page.locator(".leaflet-container")).toBeVisible();
    await expect(page.locator(MARKER)).toHaveCount(mappable);
    expect(log.tileUrls.length).toBeGreaterThan(0);
    expect(log.tileUrls.every((u) => u.includes("basemaps.cartocdn.com/dark_all/"))).toBe(true);
    expect(log.forbidden).toEqual([]);

    // The list renders 50 cards first and must not silently drop the rest.
    await expect(page.locator(CARD)).toHaveCount(50);
    const showAll = page.getByRole("button", { name: `Show all ${total} return points` });
    await clickAtCenter(page, showAll);
    await expect(page.locator(CARD)).toHaveCount(total);
    expect(log.forbidden).toEqual([]);
  });

  test("postal search returns the exact 6-digit matches", async ({ page }) => {
    const { postal, count } = postalWithExactMatch();
    await stubNetwork(page);
    await page.goto("/nearby");
    await expect(page.getByText(`${snapshot().locations.length} return points found`)).toBeVisible();

    await page.getByPlaceholder("Postal code").fill(postal);
    await page.getByRole("button", { name: "Go", exact: true }).click();

    await expect(page.getByRole("heading", { name: `Results near ${postal}` })).toBeVisible();
    await expect(page.getByText(`${count} return points found`)).toBeVisible();
    await expect(page.locator(CARD)).toHaveCount(count);
    await expect(page.locator(MARKER)).toHaveCount(count);
  });

  test("postal search falls back to the 3-digit sector when the exact code has no machine", async ({ page }) => {
    const { postal, count } = postalWithSectorFallback();
    await stubNetwork(page);
    await page.goto("/nearby");
    await expect(page.getByText(`${snapshot().locations.length} return points found`)).toBeVisible();

    await page.getByPlaceholder("Postal code").fill(postal);
    await page.getByRole("button", { name: "Go", exact: true }).click();

    await expect(page.getByRole("heading", { name: `Results near ${postal}` })).toBeVisible();
    await expect(page.getByText(`${count} return points found`)).toBeVisible();
    // The list shows the first 50 cards until "Show all" (sector 530 has 35).
    await expect(page.locator(CARD)).toHaveCount(Math.min(count, 50));
  });

  test("an unknown postal sector shows an empty result without claiming machines exist", async ({ page }) => {
    await stubNetwork(page);
    await page.goto("/nearby");
    await expect(page.getByText(`${snapshot().locations.length} return points found`)).toBeVisible();

    // 3-digit sector 999 has no machine in the snapshot.
    const unknownSector = [...Array(1000).keys()]
      .map((n) => `999${String(n).padStart(3, "0")}`)
      .find((p) => !snapshot().locations.some((l) => (l.postalCode ?? "").replace(/\D/g, "").startsWith("999")));
    const postal = unknownSector ?? "999999";

    await page.getByPlaceholder("Postal code").fill(postal);
    await page.getByRole("button", { name: "Go", exact: true }).click();

    await expect(page.getByRole("heading", { name: `Results near ${postal}` })).toBeVisible();
    await expect(page.locator(CARD)).toHaveCount(0);
    await expect(page.locator(MARKER)).toHaveCount(0);
    await expect(page.getByText(/return points found/)).toHaveCount(0);
  });

  test("when the snapshot cannot be loaded the page says so and offers a retry (no sample machines)", async ({ page }) => {
    const log = await stubNetwork(page);
    await page.route("**/rvm-locations.json", (route) => route.abort());
    await page.goto("/nearby");

    const alert = page.getByRole("alert");
    await expect(alert).toContainText("Return-point data could not be loaded");
    await expect(alert.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(page.locator(CARD)).toHaveCount(0);
    await expect(page.getByText(/return points found/)).toHaveCount(0);
    expect(log.forbidden).toEqual([]);
  });
});

test.describe("Nearby with a granted location", () => {
  test.use({ permissions: ["geolocation"], geolocation: { latitude: 1.3521, longitude: 103.8198 } });

  test("Use my location sorts by distance and shows the nearest machine first", async ({ page }) => {
    await stubNetwork(page);
    await page.goto("/nearby");
    await expect(page.getByText(`${snapshot().locations.length} return points found`)).toBeVisible();

    await page.getByRole("button", { name: /Use my location/ }).click();
    await page.getByRole("button", { name: "Allow", exact: true }).click();

    await expect(page.getByRole("heading", { name: "Sorted by distance" })).toBeVisible();
    await expect(page.locator(CARD).first()).toHaveText(expectedNearestName(1.3521, 103.8198));
    await expect(page.getByText(/^(\d+m|\d+\.\d+km)$/).first()).toBeVisible();
  });
});

/** Nearest Return Right machine in the snapshot to a position (haversine, km). */
function expectedNearestName(lat: number, lng: number): string {
  let best = { name: "", km: Infinity };
  for (const l of mappablePoints()) {
    const km = haversineKm(lat, lng, l.lat, l.lng);
    if (km < best.km) best = { name: l.name, km };
  }
  return best.name;
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
