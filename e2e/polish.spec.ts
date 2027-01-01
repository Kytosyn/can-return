import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { BASE_URL } from "./helpers/config";
import { stubNetwork } from "./helpers/network";

/**
 * Polish-stage checks (t_6cdc0d30): colour scheme, accessibility, first-paint
 * weight, and offline behaviour of the production build.
 *
 *  - theme: dark is the default when the device expresses no preference, light
 *    follows prefers-color-scheme, and there is no manual theme toggle
 *    (Eddy, 30 Dec 2026);
 *  - accessibility: axe-core (WCAG 2.0/2.1/2.2 A + AA rules) on the three
 *    pages in both themes;
 *  - weight: first paint requests no classifier chunk and no model file; the
 *    LCP is measured and budgeted;
 *  - offline: with the service worker allowed, the precache serves the shell,
 *    the starter registry and the return-point snapshot with the network off.
 */

const AXE = fs.readFileSync(path.resolve("node_modules/axe-core/axe.min.js"), "utf8");
const LCP_BUDGET_MS = 2500;

async function runAxe(page: Page, exclude: string[] = []) {
  await page.addScriptTag({ content: AXE });
  return page.evaluate(async (excl) => {
    // @ts-expect-error axe is injected above
    const res = await window.axe.run(
      { exclude: excl.map((sel) => [sel]) },
      {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
      },
    );
    return res.violations.map((v: any) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.slice(0, 4).map((n: any) => n.target.join(" ")),
    }));
  }, exclude);
}

const canvasColour = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test.describe("colour scheme follows the device", () => {
  test("dark device -> dark, light device -> light, and no class or toggle is involved", async ({ page }) => {
    await stubNetwork(page);

    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Can Return?" })).toBeVisible();
    const darkCanvas = await canvasColour(page);
    expect(darkCanvas).toBe("rgb(3, 7, 18)");

    await page.emulateMedia({ colorScheme: "light" });
    const lightCanvas = await canvasColour(page);
    expect(lightCanvas).toBe("rgb(243, 244, 246)");
    // Text follows too: a heading that was near-white is near-black now.
    const heading = await page
      .getByRole("heading", { name: "Can Return?" })
      .evaluate((el) => getComputedStyle(el).color);
    expect(heading).toBe("rgb(15, 23, 42)");

    // The scheme is CSS-only: no class or data attribute is set on <html>…
    const html = await page.evaluate(() => ({
      cls: document.documentElement.className,
      theme: document.documentElement.getAttribute("data-theme"),
    }));
    expect(html.cls).toBe("");
    expect(html.theme).toBeNull();

    // …and Settings has no theme control.
    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await expect(page.getByRole("button", { name: /theme|dark mode|light mode/i })).toHaveCount(0);
    await expect(page.getByRole("switch", { name: /theme|dark mode/i })).toHaveCount(0);
  });

  test("with no device preference the app follows the media query the browser reports", async ({ page }) => {
    // Current browsers dropped `prefers-color-scheme: no-preference`: an unset
    // preference reports as light. Dark is the CSS base (:root in
    // src/theme-vars.css, asserted by src/theme/theme-contrast.test.ts) and the
    // light values only apply inside the media query — the same construction as
    // the shared Kytosyn tokens.css. So the app always matches what the device
    // reports, and there is no third state to drift.
    await stubNetwork(page);
    await page.emulateMedia({ colorScheme: null });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Can Return?" })).toBeVisible();
    const reportsLight = await page.evaluate(() => matchMedia("(prefers-color-scheme: light)").matches);
    const canvas = await canvasColour(page);
    expect(canvas).toBe(reportsLight ? "rgb(243, 244, 246)" : "rgb(3, 7, 18)");
  });

  test("theme-color meta follows the scheme", async ({ page }) => {
    await page.goto("/");
    const metas = await page.evaluate(() =>
      [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => ({
        content: m.getAttribute("content"),
        media: m.getAttribute("media"),
      })),
    );
    expect(metas).toEqual([
      { content: "#030712", media: null },
      { content: "#f3f4f6", media: "(prefers-color-scheme: light)" },
    ]);
  });
});

test.describe("accessibility (axe-core, WCAG 2.0/2.1/2.2 A + AA)", () => {
  for (const scheme of ["dark", "light"] as const) {
    for (const route of ["/", "/nearby", "/settings"] as const) {
      test(`${route} has no axe violations in the ${scheme} theme`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await stubNetwork(page);
        await page.goto(route);
        // Let the lazy page chunk, the snapshot and the map finish.
        await expect(page.locator("h1").first()).toBeVisible();
        if (route === "/nearby") {
          await expect(page.getByText(/return points found/)).toBeVisible();
        }
        // The Leaflet marker pane is excluded from axe: 1,287 28-px markers
        // overlap at Singapore zoom levels, so `target-size` can never pass
        // there, and the accessible equivalent of that icon layer is the card
        // list under the map (one card per machine, with its own report
        // button). The markers' accessible names are asserted directly below.
        const violations = await runAxe(page, [".leaflet-container"]);
        expect(violations, JSON.stringify(violations, null, 2)).toEqual([]);
      });
    }
  }

  test("every map marker has an accessible name and a 24 px+ hit area", async ({ page }) => {
    await stubNetwork(page);
    await page.goto("/nearby");
    await expect(page.locator(".leaflet-marker-icon").first()).toBeVisible();
    const markers = await page.evaluate(() =>
      [...document.querySelectorAll(".leaflet-marker-icon")].map((el) => {
        const r = el.getBoundingClientRect();
        return {
          name: el.getAttribute("title") ?? el.getAttribute("alt") ?? el.getAttribute("aria-label"),
          w: Math.round(r.width),
          h: Math.round(r.height),
        };
      }),
    );
    expect(markers.length).toBeGreaterThan(0);
    for (const m of markers) {
      expect(m.name && m.name.length > 0, JSON.stringify(m)).toBe(true);
      expect(m.w, JSON.stringify(m)).toBeGreaterThanOrEqual(24);
      expect(m.h, JSON.stringify(m)).toBeGreaterThanOrEqual(24);
    }
  });
});

test.describe("first paint weight", () => {
  test("no classifier chunk and no model file on first paint; both load on demand", async ({ page }) => {
    const log = await stubNetwork(page);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Can Return?" })).toBeVisible();

    const firstPaint = [...log.allUrls];
    expect(firstPaint.filter((u) => /\/assets\/classifier-/.test(u))).toEqual([]);
    expect(firstPaint.filter((u) => /storage\.googleapis\.com/.test(u))).toEqual([]);
    // The experimental identify tab is the on-demand path: opening it fetches
    // the classifier chunk (and only then).
    await page.getByRole("button", { name: /Identify \(experimental\)/ }).click();
    await expect
      .poll(() => log.allUrls.filter((u) => /\/assets\/classifier-/.test(u)).length, { timeout: 15_000 })
      .toBeGreaterThan(0);
  });

  test("LCP stays within budget on the phone viewport", async ({ page }) => {
    await stubNetwork(page);
    await page.addInitScript(() => {
      (window as any).__lcp = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) (window as any).__lcp = entry.startTime;
      }).observe({ type: "largest-contentful-paint", buffered: true });
    });
    await page.goto("/", { waitUntil: "load" });
    await expect(page.getByRole("heading", { name: "Can Return?" })).toBeVisible();
    const lcp = await page.evaluate(async () => {
      await new Promise((r) => setTimeout(r, 300));
      return (window as any).__lcp as number;
    });
    console.log(`LCP (localhost preview, 390x844): ${Math.round(lcp)} ms`);
    expect(lcp).toBeGreaterThan(0);
    expect(lcp).toBeLessThan(LCP_BUDGET_MS);
  });
});

test.describe("offline behaviour (service worker precache)", () => {
  test.use({ serviceWorkers: "allow" });

  test("shell, starter registry and return-point snapshot work with the network off", async ({
    page,
    context,
  }) => {
    await page.goto(BASE_URL + "/");
    // Wait until the service worker is active and has precached its entries.
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    // A second load is served by the worker (and its precache is complete).
    await page.reload();
    await expect(page.getByRole("heading", { name: "Can Return?" })).toBeVisible();
    const controlled = await page.evaluate(() => !!navigator.serviceWorker.controller);
    expect(controlled).toBe(true);

    await context.setOffline(true);
    await page.reload();

    // Shell + lazy scan page chunk render offline.
    await expect(page.getByRole("heading", { name: "Can Return?" })).toBeVisible();
    // Manual entry still answers from the precached starter registry.
    await page.getByRole("button", { name: "Manual", exact: true }).click();
    await page.getByPlaceholder(/8888001234567/).fill("8888001234567");
    await page.getByRole("button", { name: "Check Eligibility" }).click();
    await expect(page.getByText(/not in the local product registry|Eligible|Uncertain/i).first()).toBeVisible();

    // The Nearby list renders from the precached return-point snapshot.
    await page.goto(BASE_URL + "/nearby");
    await expect(page.getByText(/return points found/)).toBeVisible({ timeout: 20_000 });

    await context.setOffline(false);
  });
});
