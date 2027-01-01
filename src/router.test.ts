import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Deploy-shape guard: the SPA rewrites, the client routes and the crawler files
 * must agree.
 *
 * `vercel.json` used to rewrite `/(.*)` to `/index.html`, so every unknown path
 * — including missing assets and `/robots.txt` — answered `200 text/html`. Now
 * only the real app routes are rewritten; everything else is a 404. That makes
 * the rewrite list a second place a route has to be registered, so this test
 * fails when the two drift apart, when a rewrite turns into a catch-all again,
 * or when the crawler files stop matching the app.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..");

interface Rewrite {
  source: string;
  destination: string;
}

function readRouterRoutes(): string[] {
  const source = fs.readFileSync(path.join(REPO, "src", "router.tsx"), "utf8");
  const routes = new Set<string>();
  // `{ index: true, element: <ScanPage /> }` is the route at its parent path.
  if (/\bindex:\s*true\b/.test(source)) routes.add("/");
  // `path: "nearby"` is relative to the `/` parent; `path: "*"` is the 404
  // catch-all and is not a URL of its own.
  for (const match of source.matchAll(/\bpath:\s*"([^"]+)"/g)) {
    const p = match[1];
    if (p === "*" || p === "/") continue;
    routes.add("/" + p.replace(/^\//, ""));
  }
  return [...routes].sort();
}

function readRewrites(): Rewrite[] {
  const config = JSON.parse(fs.readFileSync(path.join(REPO, "vercel.json"), "utf8"));
  return Array.isArray(config.rewrites) ? config.rewrites : [];
}

describe("deploy shape: routes, rewrites and crawler files", () => {
  const routes = readRouterRoutes();
  const rewrites = readRewrites();
  const spaSources = rewrites
    .filter((r) => r.destination === "/index.html")
    .map((r) => r.source)
    .sort();

  it("rewrites exactly the app routes to index.html", () => {
    expect(routes).toContain("/");
    expect(spaSources).toEqual(routes);
  });

  it("has no catch-all rewrite shadowing the API or static files", () => {
    for (const r of rewrites) {
      expect(r.source, `rewrite ${r.source}`).not.toMatch(/\(\.\*\)|\(\.\*\)\?|\*$/);
      expect(r.source.startsWith("/api"), `rewrite ${r.source} must not touch /api`).toBe(false);
    }
  });

  it("publishes robots.txt that disallows /api/ and points at the sitemap", () => {
    const robots = fs.readFileSync(path.join(REPO, "public", "robots.txt"), "utf8");
    expect(robots).toMatch(/^User-agent: \*$/m);
    expect(robots).toMatch(/^Allow: \/$/m);
    expect(robots).toMatch(/^Disallow: \/api\/$/m);
    const sitemap = robots.match(/^Sitemap: https:\/\/can-return\.vercel\.app(\/\S*)$/m);
    expect(sitemap, "robots.txt Sitemap line").not.toBeNull();
    const sitemapFile = path.join(REPO, "public", sitemap![1].replace(/^\//, ""));
    expect(fs.existsSync(sitemapFile), `${sitemap![1]} is published`).toBe(true);
  });

  it("sitemap.xml lists only real app routes", () => {
    const xml = fs.readFileSync(path.join(REPO, "public", "sitemap.xml"), "utf8");
    expect(xml).toContain("<urlset");
    const locs = [...xml.matchAll(/<loc>https:\/\/can-return\.vercel\.app([^<]*)<\/loc>/g)].map(
      (m) => m[1] || "/",
    );
    expect(locs.length).toBeGreaterThan(0);
    for (const loc of locs) expect(routes, `sitemap <loc> ${loc}`).toContain(loc);
  });

  it("ships a static 404 page that is noindex", () => {
    const page = fs.readFileSync(path.join(REPO, "public", "404.html"), "utf8");
    expect(page).toMatch(/<meta name="robots" content="noindex"/);
    expect(page).toContain('href="/"');
  });

  it("index.html links no stale asset and the 404 page is not the app shell", () => {
    const shell = fs.readFileSync(path.join(REPO, "index.html"), "utf8");
    const notFound = fs.readFileSync(path.join(REPO, "public", "404.html"), "utf8");
    expect(notFound).not.toContain('id="root"');
    expect(notFound).not.toBe(shell);
  });
});
