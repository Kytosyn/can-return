# Roadmap — Can Return? (production-ready)

_Last updated: 2 January 2027 (SGT)_

Umbrella card: `t_5c641698`. Stage cards: 1 MVP, 2 Tests, 3 Deploy, 4 Docs, 5 Polish.

**Mandate (Eddy):** a smart tool that identifies bottles and recyclables and whether
they are eligible for Singapore's BCRS (Beverage Container Return Scheme), including
SG Return 10-cent mark detection — lightweight, on-device processing.

**Live site:** https://can-return.vercel.app (Vercel project `can-return`,
`prj_x62ufpHnCqaPXkUYDruTBwQBHdyU`, team `kytosyns-projects`).
Repo: `Kytosyn/can-return`, checkout `/home/hermes/others/can-return`.

**Reviewed state:** this revision was written on branch `bot/t_6cdc0d30`
(head `314c875` + the Polish-stage docs commit, i.e. open PR #35 stacked on
open PR #34 (Docs) → #33 (Deploy) → #32 (Tests), on top of merged `main` at
`4cef685`). Production https://can-return.vercel.app was serving the build of
`main` `4cef685` (merged 1 Jan 2027 13:07 SGT) during the live checks below;
PRs #32–#35 are built and CI-green but deploy to production only when they
merge (see [`docs/DEPLOY.md`](DEPLOY.md)). The gap rows marked "Fixed" for
stage 5 carry the branch measurements from `npm run build`, `npm run
check:bundle` and `npm run test:e2e` on this branch.

## Snapshot (re-run 2 Jan 2027 SGT against production `4cef685`)

`curl -s -o /dev/null -w '%{http_code} %{content_type} %{size_download}' <url>`
for each path, plus `npm run check:live` (16 passed, 5 failed — the 5 failures
are the routing fixes that ship with unmerged PR #33, listed below).

| Path | Result on production (`4cef685`) |
|---|---|
| `/` | 200 `text/html` 1,109 B — app shell; `modulepreload` of the `tf` chunk (1,954,400 B) and the `map` chunk (149,580 B) on first paint |
| `/assets/index-CA3tY1B3.js` | 200 `application/javascript` 465,491 B |
| `/assets/index-3hkY9WRS.css` | 200 `text/css` 38,536 B |
| `/manifest.json` | 200 `application/json` 772 B |
| `/icons/icon-192.png` | 200 `image/png` 17,748 B |
| `/icons/icon-512.png` | 200 `image/png` 47,264 B |
| `/icons/icon-512-maskable.png` | 200 `image/png` 31,682 B |
| `/icons/apple-touch-icon.png` | 200 `image/png` 13,555 B |
| `/icons/favicon.svg` | 200 `image/svg+xml` 261 B |
| `/rvm-locations.json` | 200 `application/json` 303,884 B (`scrapedAt` 2026-08-31T17:57:33Z, `count` 1287) |
| `/bcrs-products.json` | 200 `application/json` 18,629 B (version 3, 46 entries) |
| `/api/reports` | 200 `application/json` 1,297 B — JSON array (7 reports, `check-api-test` probes from `check:reports-api`) |
| `/robots.txt` | **200 `text/html` 1,109 B** — SPA fallback; `public/robots.txt` exists in PR #33, not deployed yet |
| `/sitemap.xml` | **200 `text/html` 1,109 B** — same (PR #33) |
| `/nope-12345`, `/nearby/nope-12345`, `/api/nope-12345`, `/nonexistent.js` | **200 `text/html` 1,109 B** — SPA fallback; real 404s (explicit `vercel.json` rewrites + `public/404.html`) ship with PR #33 |

The five `check:live` failures on production are exactly those rows
(`/nope-12345`, `/nearby/nope-12345`, `/api/nope-12345` → expected 404;
`/robots.txt` → expected `text/plain`; `/sitemap.xml` → expected
`application/xml`). They clear when PR #33 merges; the CI `post-deploy` job
runs `check:live` again for the merge commit.

What exists and works today (branch `bot/t_11cd52d3`, base `f90a44f`):
React 18 + TypeScript + Vite PWA with a Capacitor 6 config (`android/` and
`ios/` are gitignored and no native build is published); unified live scanner
(cached native `BarcodeDetector`, `zxing-wasm` polyfill with same-origin
`/zxing_reader.wasm`, throttled, one detect in flight) plus manual entry;
eligibility verdicts from an on-device registry — the bundled curated starter
list (46 FairPrice-sourced plastic bottles) and a user-loaded registry `.json`;
SG Return 10-cent deposit-mark artwork template match (calibration precision
1.000 / recall 1.000, held-out 0.966 / 0.933); experimental MobileNet
classifier (top-1 ImageNet label only, never a verdict); nearby Return Right
map and list from the bundled 1,287-machine snapshot (keyless Leaflet + CARTO
tiles, 3-digit postal-sector search, distance sorting); opt-in RVM issue
reports through `/api/reports` (same-origin, server-generated ids, rate limit,
7-day prune, private Vercel Blob); 4 locales (en/zh/ms/ta) with a key-parity
test; IndexedDB persistence; PWA icons and manifest; docs (`README.md`,
`ARCHITECTURE.md`, `API.md`, `DEPLOY.md`, `PRIVACY.md`, `STARTER-REGISTRY.md`,
`DEPOSIT-MARK-ACCURACY.md`, `DATA-SOURCES.md`, this file) and a MIT `LICENSE`.

## Current gaps

Every row below was re-checked against `f90a44f` (repo) and production
`4cef685` on 2 Jan 2027. "Fixed" names the PR / commit that closed it; "open"
rows carry file:line evidence at `f90a44f`.

| # | Area | Status | Evidence | Stage |
|---|---|---|---|---|
| 1 | Eligibility data | **Fixed for the starter list; coverage open** | Closed: PR #6 `073c855` (Settings → Load product registry: validate, persist, refuse `version < 2` / `entries: []` / duplicate GTINs, `src/lib/eligibility/import.ts`, `scripts/check-registry-import.mjs`) and PR #30 `69703ec` (shipped `public/bcrs-products.json` v3, 46 single-container plastic bottles, each with `sourceUrl` + `checkedAt` 2027-01-01, `docs/STARTER-REGISTRY.md`). Open: coverage is 46 bottles — cans, multipacks and single water bottles whose page does not name the material are excluded (`docs/STARTER-REGISTRY.md` → "What was left out": 61 no-material, 45 multipack, …); there is no official bulk BCRS registry, and any barcode off the list answers `uncertain / not_in_registry` (`src/lib/eligibility/matcher.ts:94-112`). | 1, 5 |
| 2 | Barcode scan | **Fixed** | PR #5 `0835b68` + PR #16 `282484d`. `getDetector()` returns one cached detector: native `BarcodeDetector` where present, else the `barcode-detector` (zxing-wasm) polyfill loading the same-origin `/zxing_reader.wasm` (`src/lib/barcode/scanner.ts:17-48`); the live loop runs one `detect()` in flight every 200 ms (`src/components/scanner/UnifiedScanner.tsx:21,151-158`). | 1 |
| 3 | Container identification | **Fixed (experimental, by design); threshold uncalibrated** | PR #14 `2adb9c3`: no random vectors; `IMAGENET_CLASS_TO_CATEGORY` maps 6 ImageNet classes, `mapPredictions()` trusts only the top-1 label at >= 15% (`src/lib/classifier/packaging-classifier.ts:44-66,101-182`); `npm run check:classifier-map` guards the map in CI. Open: the 15% bar is uncalibrated and no drinks-can class exists — needs labelled container photos (`t_e2acc0c7` line of work). | 1, 5 |
| 4 | SG Return 10c mark | **Fixed; field-photo evaluation open** | PR #29 `121acf4` (two labelled sets + CI gate) and PR #31 `91f6d7e` (multi-scale/rotation NCC against the mark's own artwork + inner "10c / SG / RETURN" lettering, `src/lib/deposit-mark/analyze.ts`, template `mark-template.ts`). Measured (`npm run measure:deposit`): calibration 108 frames (56 pos / 52 neg) TP 56 / FP 0 / FN 0 / TN 52 → P 1.000 / R 1.000 / FPR 0.000; held-out 60 frames (30 / 30) TP 28 / FP 1 / FN 2 / TN 29 → P 0.966 / R 0.933 / FPR 0.033. Gate `npm run check:deposit` + `analyze.test.ts` (P >= 0.90, R >= 0.80, FPR <= 0.10) and `check:mark-template`. Open: both sets composite the same official artwork, so this is not a field-photo evaluation. (`t_217ba0fa` / PR #7 took a text-reading approach; closed unmerged, superseded by #29/#31.) | 1, 2, 5 |
| 5 | Scheme rules | **Fixed** | PR #29 `121acf4` / `db6a42b`: `SCHEME_START` (1 Apr 2026) and `MARK_MANDATORY_FROM` (1 Oct 2026) constants, post-1-Oct-2026 copy (`src/lib/eligibility/matcher.ts:11-14,136-156`), BCRS covers all plastics and metals (`:30-38`), off-list barcodes `uncertain` and `not_eligible` only for confirmed exclusions (`:94-134`). The pre-transition branch needs an injected `now` and only exists for tests. | 1 |
| 6 | PWA install | **Fixed** | PR #5 `6dbea67`: `public/icons/icon-192.png`, `icon-512.png`, `icon-512-maskable.png` exist and are the three icons in `public/manifest.json`; `apple-touch-icon.png` and `favicon.svg` exist and are linked from `index.html`; production serves them as `image/png` / `image/svg+xml` (snapshot table above) and `check:live` asserts every manifest icon and every asset `index.html` references. | 1 |
| 7 | Engineering hygiene | **Fixed except lint** | `package-lock.json` committed; Vitest 13 files / 235 tests (`npm test`: 169 app tests + 66 theme-contrast assertions); Playwright e2e 42 checks (`npm run test:e2e`: 29 from PR #32 `dd1cf7a` + 13 from PR #35 `314c875`); CI `.github/workflows/ci.yml` runs `npm ci`, `npm test`, the three `check:*` gates, `check:theme-vars`, `npm run build`, `check:bundle`, `npx playwright test`, and a `post-deploy` `check:live` on push to `main` (PR #12 `2cd826f`). `LICENSE` (MIT) added in the Docs stage (`t_11cd52d3`). Still open: no ESLint/Prettier config. | 2, 4 |
| 8 | Map / return-point data | **Fixed; snapshot age is a known limit** | PR #2 `7e0dbee` (Mapbox GL removed, keyless Leaflet + CARTO `dark_all`), PR #3 `b2017d0` (exact or 3-digit postal-sector match, show-all instead of a silent 50-item cut, `src/lib/return-points/service.ts:201-221`, `src/pages/NearbyPage.tsx:195,227`), PR #22 `c959e65` (honest load-failure state, no sample machines), PR #28 `0e15910` (snapshot-only, real capture date + age, UNKNOWN ≠ Online). Open: the snapshot is from 2026-08-31T17:57:33Z (124 days old on 2 Jan 2027) and can only be refreshed from a Singapore network; map tiles need network (`docs/ARCHITECTURE.md` → "Return-point snapshot"). | 1, 3 |
| 9 | Reports | **Fixed; single-Blob concurrency residual** | `d2d7eed` (opt-in + disclosure), PR #20 `8fa3252` (conditional `ifMatch` writes + verify-and-retry), PR #27 `020d440` (private Blob, authenticated `get()`): same-origin only, server-generated `id`/`createdAt`, 5 POSTs / 10 min per instance, 200-char cap, 7-day prune, 2000-report cap — `api/reports.ts`, `docs/API.md`. Residual (documented, measured in `api/reports.test.ts`): one Blob file means a large simultaneous burst can still lose reports, and the rate limit is per warm instance. | 1, 4 |
| 10 | Weight | **Fixed** | PR #35 `314c875`: leaf routes are code-split (`src/router.tsx` lazy pages + `Suspense` in `src/components/ui/Layout.tsx`), the identify tab is lazy in `src/pages/ScanPage.tsx`, and the classifier (TF.js + MobileNet) is imported on demand when the camera starts (`src/components/scanner/UnifiedScanner.tsx:89-112`). `vite.config.ts` chunks by module id — a named manual `tf` chunk swallowed Rollup's CommonJS helper, which is what made the entry chunk import the 1.95 MB chunk and Vite emit a `modulepreload` for it — and excludes `assets/classifier-*.js` from the precache with a CacheFirst runtime route. Measured (`npm run build` + `npm run check:bundle`, real file sizes): entry JS 376.11 KiB raw / 117.80 KiB gzip (was 465,491 B on production `4cef685`), CSS 42.17 KiB in 2 files, `index.html` modulepreloads only the 0.67 KiB cjs helper, classifier chunk 1,907.98 KiB on demand, precache 28 entries / ~2.1 MiB (was 21 entries / 3,938 KiB). LCP 216–552 ms against a 2,500 ms budget (`e2e/polish.spec.ts`, 390x844, preview server). `npm run check:bundle` runs in CI after the build. | 5 |
| 11 | Theme / design / a11y | **Fixed** | PR #35 `314c875`: the palette is CSS variables in `src/theme-vars.css` (generated by `scripts/gen-theme-vars.mjs`): `:root` dark, `@media (prefers-color-scheme: light)` mirrored; `tailwind.config.js` maps every colour to `rgb(var(--c-…))`; `index.html` no longer hardcodes `class="dark"` and adds a light `theme-color`; no toggle, no `data-theme`. Design system v1.2 control boundaries applied as `--c-control` (`#6b7a86` dark / `#6f7c84` light, the `--kyt-border-control` values) on inputs and buttons — `kytosyn-components.css` itself is not consumed (Tailwind app, own green brand). Contrast repairs: `gray-500`/`gray-600` → `muted`, `red-600` → `red-400`, `green-700` → `green-400`, input borders → `control`. `:focus-visible` outline, ≥ 44 px targets, labels/`aria-pressed`/`aria-expanded`, map markers 28 px with `title`/`alt`, camera-error alert with retry. axe-core WCAG 2.0/2.1/2.2 A+AA clean on `/`, `/nearby`, `/settings` in dark **and** light (Leaflet marker pane excluded; marker names asserted directly). Locale key parity 16 tests, plus the scanner status labels, Nearby report sheet, report form and map legend/popup moved to en/zh/ms/ta. See [`docs/ACCESSIBILITY.md`](ACCESSIBILITY.md). Residual: library error messages from `PackageScanner`/`DepositMarkScanner` (`err.message`) are surfaced untranslated; the map popup HTML keeps its own dark colours by design (it is drawn inside the map). | 5 |
| 12 | Docs drift | **Fixed in this stage** | `t_11cd52d3`: README features / getting started / test / structure / privacy rewritten against `f90a44f`; ARCHITECTURE diagram, network list, bundle size and Capacitor claims corrected; PRIVACY reports-upload, registry-refresh, camera-decode and scan-history wording corrected; `docs/DATA-SOURCES.md` added; `LICENSE` (MIT) added and `"license": "MIT"` in `package.json`; this ROADMAP rebuilt from fresh live checks and fresh file:line evidence. Residual: the in-app Settings → Privacy Notice strings (`src/i18n/locales/*.json`, `privacy.scanHistoryDesc` / `privacy.databaseUpdatesDesc`) still describe a history screen and a generic "database sync" — `docs/PRIVACY.md` is the corrected wording and the history screen is card `t_659dee63` (open PR #23). Clean-checkout verification recorded in the stage-4 status below. | 4 |

## Stages and acceptance checks

### 1. MVP (`can-return: MVP`)
Close mandate gaps so every capability works end to end on a phone-sized viewport.

- Eligibility: verdicts come from a real, replaceable dataset loaded on-device (or the UI states clearly when only sample data is loaded); DB sync path exists with offline cache + versioning; barcode normalisation handles spaces, UPC-A↔EAN-13, check digit; post-transition rules correct as of 31 Dec 2026; verdict copy honest about "not in dataset".
- Barcode: manual entry and live scan work on Android Chrome **and** iOS Safari (polyfill path), detector instance cached, one eligibility lookup per scan.
- Container ID: returns a non-random material hint with confidence and BCRS hint, or is labelled experimental and hidden from the primary verdict until real reference embeddings exist; never blocks the verdict.
- SG Return mark: matches the mark's own artwork + inner lettering (no "detected" claim without a lettering match), measured accuracy stated in the UI and `docs/DEPOSIT-MARK-ACCURACY.md` (calibration precision 1.00 / recall 1.00 / FPR 0.00; held-out precision 0.97 / recall 0.93 / FPR 0.03), CI accuracy gate in `analyze.test.ts` + `npm run check:deposit`, no overlapping passes, bounded per-pass time; `detected` never changes an eligibility verdict (barcode decides).
- Nearby: live return points with offline fallback, map renders without a Mapbox token, distance shown when located, postal search not silently truncated.
- PWA icons present, manifest valid, installable.
- `npm run build` (tsc + vite) passes; changes pushed to `Kytosyn/can-return`; deploy URL recorded.
- Exit: all checks above verified on a phone viewport; commit ids + deploy URL in the card completion.

**Status (2 Jan 2027 SGT): covered** by merged PRs #2, #3, #5 (`0835b68`),
#6, #12, #14, #16, #20, #22, #27, #28, #29, #30, #31. The one MVP bullet that
changed shape: return points are **snapshot-only** rather than live, by decision
2 below (the upstream endpoint answered 403); the map renders keyless on
Leaflet + CARTO. Open follow-ups are rows 1 (coverage), 3 (threshold) and 4
(field photos) of the gap table.

### 2. Tests (`can-return: Tests`)
- `npm test` runs Vitest unit suites: eligibility verdict matrix (all branches, boundary 150 ml / 3000 ml, transition date injected), barcode normalisation, haversine/sort/postal/normalise location, deposit-mark detector accuracy gate on the calibration + held-out fixture sets (confusion matrix; fails below precision 0.90 / recall 0.80 / FPR 0.10), classifier similarity math, reports API validation.
- Playwright e2e on a phone viewport: manual entry → verdict, nearby list + postal search, offline fallback, report form → API.
- CI workflow (install from committed lockfile, typecheck, unit, build) runs on push/PR and is green.
- Exit: suite fails on an injected regression; thresholds documented; lockfile committed.

**Status (2 Jan 2027 SGT): covered.** `npm test` = 12 Vitest files / 169 tests
(verdict matrix with 150 ml / 3000 ml bounds and an injected `now`, GTIN
normalisation, registry sync/import, shipped starter registry, postal filter,
i18n parity, deposit-mark accuracy gate on both labelled sets, classifier map,
scanner lock, router ↔ `vercel.json` ↔ crawler files, reports API + reports
store, reports concurrency simulation). `npm run test:e2e` = 29 Playwright
checks (Chromium, 390x844, production build via `vite preview`): manual entry
verdicts, registry import + refusals, nearby snapshot list (count from
`public/rvm-locations.json`, capture date, age, stale note, 50 → all cards),
Leaflet/CARTO map markers and tiles, postal exact + sector search, offline
snapshot fallback, distance sort with a granted location, report form → device
save, opt-in `Send anonymously` → `/api/reports` payload + 429/500 states,
language switch, delete local data, the live scanner driven by Chromium's fake
camera (barcode verdicts + SG Return 10c mark matched / not seen, and no
verdict from a visual match), and the 404 page (PR #32 + PR #33). CI runs both
suites on every PR. Injected regression check (unknown barcode →
`not_eligible`): `matcher.test.ts` 1 failed and the two e2e unknown-barcode
tests failed before revert.

### 3. Deploy (`can-return: Deploy`)
- Documented, repeatable production deploy path (Vercel Git integration or CLI) and rollback step; no new paid add-ons.
- Required env vars listed in `.env.example` / docs without secret values (verify `VITE_MAPBOX_TOKEN` and Vercel Blob token state on the live project).
- Live post-deploy checks pass: `/`, `/manifest.json`, icons, `/rvm-locations.json`, `/api/reports` GET/POST, SPA rewrite does not shadow API/static files, upstream BCRS API shape verified or fallback proven.
- Exit: live URL serves the stage-1 build; checks recorded in the card.

**Status (2 Jan 2027 SGT): covered on branch, awaiting merge.** PR #33
(`bot/t_b6940cb8`, commits `5a2478a`, `de215a6`, `f90a44f`) adds
[`docs/DEPLOY.md`](DEPLOY.md) (Git-integration deploy path, env vars, rollback),
`.env.example`, explicit SPA rewrites for `/`, `/nearby`, `/settings` only,
`public/404.html` (noindex) + in-app `NotFoundPage`, `public/robots.txt`,
`public/sitemap.xml`, `src/router.test.ts`, `e2e/not-found.spec.ts` and the
matching `check:live` asserts. Verified on the branch: `npm test` 169/169,
`npm run test:e2e` 29/29, the three `check:*` gates pass, `npm run build` OK.
Preview deployment built green (Deployment Protection 302, like all previews);
production is still `4cef685` until #32/#33 merge, so the five new `check:live`
asserts fail there exactly as expected (snapshot table above). No build-time
env var is required; `BLOB_READ_WRITE_TOKEN` is set server-side (live
`GET /api/reports` 200 via the authenticated private `get()`), and
`VITE_MAPBOX_TOKEN` is referenced nowhere in `src/`.

### 4. Docs (`can-return: Docs`)
- README, ARCHITECTURE, PRIVACY reconciled with the code: data sources + attribution, limitations, privacy notice covers reports upload, structure matches files, MIT LICENSE file added.
- ROADMAP status updated per stage; "getting started / test / deploy" verified from a clean checkout.

**Status (2 Jan 2027 SGT): covered** on branch `bot/t_11cd52d3` (base `f90a44f`).

- `README.md` — features (starter registry + import, deposit-mark numbers,
  classifier limits, nearby snapshot, reports opt-in), Getting Started
  (`npm ci`, dev, build, `npm test`, `npm run test:e2e`, every `check:*`,
  `measure:deposit`, `refresh:rvm`, `check:live`), project structure matched to
  the real tree, privacy section corrected (registry is a bundled static file,
  not a daily API sync), docs index, MIT LICENSE link.
- `docs/ARCHITECTURE.md` — diagram redrawn (no "Dataset Sync API" box: the
  registry is a same-origin static file; `/api/reports` is the only write
  endpoint), Capacitor claim corrected (no push notifications; `android/`/`ios/`
  gitignored, no published native build), bundle-size claim replaced with
  measured numbers, network-request list reconciled.
- `docs/PRIVACY.md` — registry-refresh wording corrected (same-origin starter
  list re-read after 24 h, not an external dataset API), camera/barcode
  decoding notes the on-device zxing-wasm polyfill and local wasm file, scan
  history described as stored-but-not-yet-shown, reports upload wording matches
  `docs/API.md`.
- `docs/DATA-SOURCES.md` (new) — BCRS rules (NEA), starter registry (FairPrice
  pages, per-row sources), return-point snapshot (bts.bcrs.sg, captured
  2026-08-31), SG Return mark artwork (bcrs.sg, © BCRS Ltd.), MobileNet v2
  weights, CARTO/OSM tiles, zxing-wasm, third-party licences.
- `LICENSE` (new, MIT) + `"license": "MIT"` in `package.json`.
- `docs/ROADMAP.md` (this file) — header, snapshot table and gap table rebuilt
  from fresh runs.

**Clean-checkout verification** (this branch in its own worktree, fresh
`npm ci`, Node 26.15.1 / npm 12.2.2):

| Command | Result |
|---|---|
| `npm ci` | ok (541 MB `node_modules`; npm 12 prints an `install-scripts` notice for `esbuild`, build and tests still run) |
| `npm test` | 12 files, 169 passed (21.4 s) |
| `npm run check:mark-template` | `mark-template.ts is up to date` |
| `npm run check:deposit` | gate passed on both sets (calibration P 1.000 / R 1.000 / FPR 0.000; held-out P 0.966 / R 0.933 / FPR 0.033) |
| `npm run check:classifier-map` | PASS |
| `npm run check:registry` | 49 passed, 0 failed |
| `npm run build` | ✓ built in 16.8 s; `index` 436.28 kB (148.69 gzip), `tf` 1,954.40 kB (323.87 gzip), `map` 149.58 kB (43.36 gzip), `scanner` 43.22 kB (15.23 gzip), css 38.72 kB (11.24 gzip); PWA precache 21 entries / 3,934.30 KiB |
| `npm run test:e2e` | 29 passed (needs `npx playwright install chromium` on a new machine) |
| `npm run check:live` (production) | 16 passed, 5 failed — the PR #33 routing asserts, expected until #33 merges |

### 5. Polish (`can-return: Polish`)
- Theme follows `prefers-color-scheme` (dark default, no manual toggle); design system v1.2 tokens applied in a deploy-approved change.
- Accessibility pass: contrast, focus states, labels, 44 px touch targets; i18n hardcoded strings removed and locale key parity checked.
- Performance: on-demand model load, throttled detector, measured mobile bundle/LCP budgets recorded.
- Reports API hardened (server-side id/timestamp, rate limit, disclosure); final readiness sign-off.

**Status (2 Jan 2027 SGT): covered** on branch `bot/t_6cdc0d30` (base `496aa18`,
open PR #35). See [`docs/ACCESSIBILITY.md`](ACCESSIBILITY.md) for the full
checklist and how to re-run each check.

- **Theme** — palette as CSS variables (`src/theme-vars.css`, generated by
  `scripts/gen-theme-vars.mjs`): `:root` dark, `@media (prefers-color-scheme:
  light)` mirrored; `tailwind.config.js` maps every colour to
  `rgb(var(--c-…))`; `index.html` drops `class="dark"` and adds a light
  `theme-color`. No toggle, no `data-theme`. Design system v1.2 control
  boundaries (`--kyt-border-control`: `#6b7a86` dark / `#6f7c84` light) applied
  as the `control` token on inputs and buttons; `kytosyn-components.css` itself
  is not consumed by this Tailwind app. `src/theme/theme-contrast.test.ts` (66
  assertions) checks every fg/bg pair in both themes; `npm run check:theme-vars`
  in CI checks the generated file.
- **Accessibility** — `:focus-visible` outline everywhere, ≥ 44 px targets, labels
  and `aria-pressed`/`aria-expanded` states, 28 px map markers with `title`/`alt`
  names, camera-error alert with retry. axe-core (WCAG 2.0/2.1/2.2 A+AA) reports
  **0 violations** on `/`, `/nearby`, `/settings` in dark **and** light
  (`e2e/polish.spec.ts`; Leaflet's marker pane is excluded from axe and its
  markers are asserted directly). Contrast repairs: `gray-500`/`gray-600` →
  `muted`, `red-600` → `red-400`, `green-700` → `green-400`.
- **i18n** — scanner status labels, Stop/Loading, Nearby report sheet, the whole
  report form and the map legend/popup now come from en/zh/ms/ta; parity test 16
  passes.
- **Performance** — lazy routes, lazy identify tab, classifier imported only when
  the camera starts; chunking by module id so the TF.js chunk stays off first
  paint; precache 21 → 28 entries but 3,938 → ~2.1 MiB (classifier excluded,
  CacheFirst after first use). `npm run check:bundle` (CI, 12 asserts): entry JS
  376.11 KiB raw / 117.80 KiB gzip, modulepreload 0.67 KiB, CSS 42.17 KiB,
  classifier 1,907.98 KiB on demand. LCP 216–552 ms vs a 2,500 ms budget.
- **Offline** — `e2e/polish.spec.ts` runs the service worker for real: after one
  online visit the shell, the starter registry (manual-entry verdict) and the
  1,287-machine snapshot all work with the network off.
- **Verification** — `npm test` 13 files / 235 passed; `npm run test:e2e` 42
  passed; `check:bundle`, `check:theme-vars`, `check:mark-template`,
  `check:deposit`, `check:classifier-map`, `check:registry` pass; `npm run build`
  OK. Production is unchanged (`main` `4cef685`) until PRs #32–#35 merge; this
  branch deploys as a Vercel preview.
- **Still open** (carried forward, none blocking production): coverage row 1
  (cans / single water bottles need a public source naming the material), row 3
  classifier 15 % threshold uncalibrated, row 4 field photos of containers,
  row 9 single-Blob report concurrency, no ESLint/Prettier config (row 7), the
  in-app Privacy Notice strings (row 12 residual).

## Open decisions (need Eddy / COS)

1. **Dataset source** for BCRS-eligible products — **decided (Eddy, 1 Jan 2027,
   t_4817d629; delivered on t_c5be6986):** a curated starter list from public
   sources ships as the default registry. `public/bcrs-products.json` (v3, 46
   entries) carries a barcode, product, producer, material, size, `sourceUrl`
   and `checkedAt` for every single-container plastic bottle checked against its
   NTUC FairPrice product page (method, inclusion rules and the full source
   table in `docs/STARTER-REGISTRY.md`); barcodes not on the list stay
   `uncertain`. Still open: widening coverage — cans and single water bottles
   need a public source that names the material (aluminium vs steel;
   PET/resin), which the retailer pages reached so far do not state.
2. **`bts.bcrs.sg`** (unofficial BCRS BTS endpoint powering Return Right) —
   **decided 1 Jan 2027 (CoS, card t_6eec2a69): snapshot-only.** The endpoint
   answered HTTP 403 (Azure Application Gateway) on every path from both egress
   points we can reach (CT100 and the Hermes web-extract egress) on 2026-12-31.
   `public/rvm-locations.json` (captured 2026-08-31T17:57:33Z, 1287 machines)
   is the only return-point source: the app makes no live return-point request,
   shows the snapshot's capture date and age instead of "updated today", and has
   a documented refresh path (`scripts/refresh-rvm-snapshot.mjs`, see
   `docs/ARCHITECTURE.md` → "Return-point snapshot"). Revisit only if a working
   live source is verified from a Singapore network.
3. **Mapbox** — **resolved 1 Jan 2027 (PR #2 `7e0dbee`):** Mapbox GL and the
   token path were removed; the map is keyless Leaflet + CARTO `dark_all`
   tiles. `VITE_MAPBOX_TOKEN` is referenced nowhere in `src/`.
4. **Reports feature** — **kept, opt-in and disclosed.** Off by default, each
   send needs a confirmation tap, the payload is disclosed field by field in
   `docs/PRIVACY.md`, and the API is same-origin with server-generated ids, a
   rate limit and a 7-day prune (`docs/API.md`). Nothing further is needed
   unless Eddy wants the feature hidden; say so and it is a one-line config
   change.
5. **Reference images** for SG Return mark and container material: the SG
   Return mark has two labelled synthetic sets (108 calibration + 60 held-out
   frames compositing the public bcrs.sg mark artwork, `fixtures/deposit-mark/`
   and `fixtures/deposit-mark-heldout/`); real **field photos** of containers in
   hand are still needed to validate the detector outside synthetic frames.
   Labelled container **photos** are still needed to calibrate the classifier's
   15% threshold (gap row 3). No purchase is needed to keep going; photos must
   come from someone with a device in Singapore.
