# Deploying Can Return?

Production: **https://can-return.vercel.app**

| | |
|---|---|
| Host | Vercel, team `kytosyns-projects`, project `can-return` (`prj_x62ufpHnCqaPXkUYDruTBwQBHdyU`) |
| Repository | `Kytosyn/can-return`, default branch `main` |
| Build | `npm run build` → `tsc --noEmit && vite build`, output `dist/` (see `vercel.json`) |
| Runtime pieces | static files from `dist/` + one serverless function `api/reports.ts` + one Vercel Blob store (reports) |
| Paid add-ons | none — static hosting, the function and the Blob store all sit in the free tier |

## How a deploy happens

Deploys go through Vercel's GitHub integration; there is no manual upload step and
no Vercel CLI token on the KS-5-B host.

1. Work on a feature branch `bot/<card-id>` and open a pull request against `main`.
2. Every push to a branch (or PR) triggers a **Preview** deployment
   (`https://can-return-<hash>-kytosyns-projects.vercel.app`). Its state is
   reported back to GitHub as a Deployment/commit status, and PR checks show it.
3. Merging the PR to `main` triggers a **Production** deployment of the merge
   commit. Vercel reports it as a GitHub Deployment with `environment=Production`
   and `sha=<merge commit>`.
4. The `post-deploy` job in `.github/workflows/ci.yml` waits for that exact
   production deployment to report `success`, then runs `npm run check:live`
   against https://can-return.vercel.app. A red `post-deploy` job means the live
   site is not the build that was merged, or a live check regressed.

Rollback does not need a rebuild — see below. Nothing in this pipeline needs a
paid feature.

## Environment variables

`.env.example` lists every variable. Summary of what is actually needed:

| Variable | Where | Needed? | State on the live project |
|---|---|---|---|
| `BLOB_READ_WRITE_TOKEN` | Vercel server-side (injected when the Blob store is connected) | yes, for `/api/reports` | set — the live `GET /api/reports` answers 200 with a JSON array, and reads go through the authenticated `get()` call with private blob access, which only works with the token present; `npm run check:reports-api` exercises POST, validation and rate limiting |
| `VITE_MAPBOX_TOKEN` | Vercel build-time | no | not referenced anywhere in `src/` — the map is Leaflet with keyless CARTO tiles (`dist/assets/*.js` contains no `mapbox`); any leftover value has no effect |

No build-time env var is required. The app ships its registry
(`public/bcrs-products.json`) and return-point snapshot
(`public/rvm-locations.json`) as static files.

## Routing: SPA rewrites, 404s and crawler files

`vercel.json` rewrites **only the app routes** declared in `src/router.tsx`
(`/`, `/nearby`, `/settings`) to `/index.html`. Consequences:

- An **unknown path** (`/nope-12345`) is answered by `public/404.html` with HTTP
  **404** and `<meta name="robots" content="noindex">`. It is not a soft 404 with
  the app shell. Inside the app (client-side navigation, the service worker's
  navigation fallback, `vite preview`) the router's `*` catch-all renders
  `src/pages/NotFoundPage.tsx`, which also sets `noindex` and the 404 title while
  mounted.
- **`/api/*`** is never rewritten: unmatched API paths are a 404 from the
  function layer, never the app shell. Vercel checks the filesystem and the
  functions before rewrites anyway; with explicit route rewrites there is no
  pattern that could swallow them.
- **Missing static assets** are a real 404 with a JSON/HTML error body, not
  `200 text/html`.
- **`/robots.txt`** is a static file: `text/plain`, `Allow: /`,
  `Disallow: /api/`, `Sitemap: https://can-return.vercel.app/sitemap.xml`.
  **`/sitemap.xml`** lists `/` and `/nearby`.

Adding a client route therefore means two edits: the route in `src/router.tsx`
and a rewrite entry in `vercel.json`. `src/router.test.ts` fails if the two lists
drift apart, if a rewrite becomes a catch-all or touches `/api`, or if
`robots.txt`/`sitemap.xml`/`404.html` stop matching the app.

## Post-deploy verification

```bash
# 1. The full live check (defaults to production; pass a preview URL to check a
#    preview deployment before merging):
npm run check:live
npm run check:live -- https://can-return-<hash>-kytosyns-projects.vercel.app

# 2. The reports API (posts a few "check-api-test" reports, then checks the
#    same-origin rule, server-side ids, description cap, validation and 429):
npm run check:reports-api

# 3. The raw shape of the routing fixes:
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' https://can-return.vercel.app/robots.txt
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' https://can-return.vercel.app/sitemap.xml
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' https://can-return.vercel.app/nope-12345
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' https://can-return.vercel.app/api/nope-12345
```

`check:live` asserts statuses, content types and payload shapes:

- `/` (and `/nearby`, `/settings`) → 200 `text/html`, the app shell (`id="root"`);
- `/nope-12345`, `/nearby/nope-12345` → 404, noindex page, never the shell;
- `/api/nope-12345` → 404, not the shell;
- `/robots.txt` → 200 `text/plain` with `Disallow: /api/` and a `Sitemap:` line;
- `/sitemap.xml` → 200 `application/xml` with a `<urlset>`;
- `/manifest.json`, every icon it advertises, `/icons/favicon.svg`,
  `/rvm-locations.json` (valid `scrapedAt`, `count === locations.length`) and
  every asset `index.html` references → its real content type, not HTML;
- `/api/reports` → 200 JSON array.

Note: `check:live` includes the robots/404 assertions added with the deploy
stage, so it fails when pointed at a deployment built before them. That is the
expected signal that a build predates these files, not a regression.

## Rollback

Fastest, no rebuild:

1. Open the Vercel dashboard → team `kytosyns-projects` → project `can-return` →
   **Deployments**.
2. Find the last known-good **Production** deployment (the list shows commit
   SHAs; production deployments are marked Production) and use its ⋯ menu →
   **Instant Rollback** (if that entry is not shown for your role, use
   **Promote to Production** on that deployment instead — same effect for a
   static build).
3. Traffic to https://can-return.vercel.app switches back to that build within
   seconds. Run `npm run check:live` to confirm the site is the old build (its
   new robots/404 checks will report failures against pre-deploy builds — see
   the note above).

Through git (keeps the history linear and re-deploys from a commit):

1. `git revert <merge commit sha>` on a branch, open a PR, merge it; Vercel then
   deploys the reverted tree to production and the `post-deploy` job verifies it.
2. Do not force-push `main`; a merge revert is the supported path.

## Local parity

`npm run build` produces exactly what Vercel serves in `dist/`. `npm run preview`
serves `dist/` on `http://127.0.0.1:4173` (the e2e suite uses port 4823 via
`playwright.config.ts`). `vite preview` applies the SPA fallback to every path,
so unknown paths return the shell there and only render the in-app 404 page —
the HTTP-404 behaviour is Vercel's, and is verified on preview/production
deployments by `check:live`.
