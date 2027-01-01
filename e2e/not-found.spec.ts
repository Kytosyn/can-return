import { test, expect } from "@playwright/test";
import { stubNetwork } from "./helpers/network";

/**
 * Unknown routes and the crawler files shipped in `public/`.
 *
 * On Vercel an unknown path never reaches the app: `vercel.json` rewrites only
 * the routes in `src/router.tsx`, so `/nope-12345` is a real 404 served by
 * `public/404.html`. `vite preview` (the server this suite runs against) applies
 * the SPA fallback to every path, so here the router's `*` catch-all renders
 * `NotFoundPage` — the same page a client-side navigation to a bad path gets —
 * and must set `noindex` while it is mounted.
 */
test.describe("Unknown route and crawler files", () => {
  test("an unknown path renders the 404 page, noindex, and links back home", async ({ page }) => {
    await stubNetwork(page);
    await page.goto("/nope-12345");

    await expect(page.getByTestId("not-found")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await expect(page).toHaveTitle(/Page not found/);
    // Exactly one robots meta while the 404 page is mounted, and it is noindex.
    await expect(page.locator('meta[name="robots"]')).toHaveCount(1);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");

    await page.getByRole("link", { name: "Check a container" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("not-found")).toHaveCount(0);
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  });

  test("a nested unknown path also lands on the 404 page", async ({ page }) => {
    await stubNetwork(page);
    await page.goto("/nearby/nope-12345");
    await expect(page.getByTestId("not-found")).toBeVisible();
  });

  test("the build serves robots.txt and sitemap.xml with the right content types", async ({ request }) => {
    const robots = await request.get("/robots.txt");
    expect(robots.status()).toBe(200);
    expect(robots.headers()["content-type"]).toContain("text/plain");
    const robotsBody = await robots.text();
    expect(robotsBody).toMatch(/^User-agent: \*$/m);
    expect(robotsBody).toMatch(/^Allow: \/$/m);
    expect(robotsBody).toMatch(/^Disallow: \/api\/$/m);
    expect(robotsBody).toMatch(/^Sitemap: https:\/\/can-return\.vercel\.app\/sitemap\.xml$/m);

    const sitemap = await request.get("/sitemap.xml");
    expect(sitemap.status()).toBe(200);
    expect(sitemap.headers()["content-type"]).toMatch(/application\/xml|text\/xml/);
    const sitemapBody = await sitemap.text();
    expect(sitemapBody).toContain("<urlset");
    expect(sitemapBody).toContain("<loc>https://can-return.vercel.app/</loc>");

    // public/404.html is part of the build for Vercel's static 404 handler.
    const notFound = await request.get("/404.html");
    expect(notFound.status()).toBe(200);
    const body = await notFound.text();
    expect(body).toMatch(/<meta name="robots" content="noindex"/);
    expect(body).not.toContain('id="root"');
  });
});
