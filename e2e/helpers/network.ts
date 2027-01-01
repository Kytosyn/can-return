/**
 * Network stubs shared by the Playwright specs.
 *
 * Everything the app may reach off-origin is answered locally so the suite is
 * deterministic and works without internet:
 *  - CARTO map tiles → a 1x1 PNG (the request URL is still asserted, so the
 *    map's tile source is exercised),
 *  - the Google MobileNet model download → aborted (the classifier stays in its
 *    "loading" state and the experimental classify pass never runs; it is not
 *    part of any verdict),
 *  - /api/reports → JSON `[]` for GET (the client merges community reports on
 *    the Nearby map) and a configurable handler for POST.
 */
import { PNG } from "pngjs";
import type { Page, Request } from "@playwright/test";

function tilePng(): Buffer {
  const png = new PNG({ width: 8, height: 8 });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = 20;
    png.data[i + 1] = 24;
    png.data[i + 2] = 32;
    png.data[i + 3] = 255;
  }
  return PNG.sync.write(png);
}

export interface NetworkLog {
  tileUrls: string[];
  apiGets: number;
  apiPosts: { body: string; json: unknown }[];
  /** Every URL the page requested, for "makes no live return-point request" checks. */
  allUrls: string[];
  /** Requests to the third-party endpoints the docs say are never called. */
  forbidden: string[];
}

export interface ApiPostResponse {
  status: number;
  body: unknown;
}

export interface StubOptions {
  /** Answer POST /api/reports. Default: 201 echoing the posted report with a server id. */
  onPost?: (json: any) => ApiPostResponse;
  /** Community reports returned by GET /api/reports. Default []. */
  reports?: unknown[];
}

const FORBIDDEN = [/bts\.bcrs\.sg/i, /returnright\.sg/i, /api\.mapbox\.com/i];

export async function stubNetwork(page: Page, options: StubOptions = {}): Promise<NetworkLog> {
  const log: NetworkLog = { tileUrls: [], apiGets: 0, apiPosts: [], allUrls: [], forbidden: [] };
  const tile = tilePng();

  page.on("request", (req: Request) => {
    const url = req.url();
    log.allUrls.push(url);
    if (FORBIDDEN.some((re) => re.test(url))) log.forbidden.push(url);
  });

  await page.route(/basemaps\.cartocdn\.com\//, async (route) => {
    log.tileUrls.push(route.request().url());
    await route.fulfill({ status: 200, contentType: "image/png", body: tile });
  });
  await page.route(/storage\.googleapis\.com\//, (route) => route.abort());

  await page.route("**/api/reports", async (route) => {
    const req = route.request();
    if (req.method() === "GET") {
      log.apiGets += 1;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(options.reports ?? []),
      });
    }
    if (req.method() === "POST") {
      const body = req.postData() ?? "";
      let json: unknown = null;
      try { json = JSON.parse(body); } catch { /* recorded as raw text */ }
      log.apiPosts.push({ body, json });
      if (options.onPost) {
        const res = options.onPost(json);
        return route.fulfill({
          status: res.status,
          contentType: "application/json",
          body: JSON.stringify(res.body),
        });
      }
      const echo = { ...(json as object), id: "srv-test-report", createdAt: "2027-01-01T00:00:00.000Z" };
      return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(echo) });
    }
    return route.fulfill({ status: 405, contentType: "application/json", body: "{}" });
  });

  return log;
}
