# Roadmap — Can Return? (production-ready)

_Last updated: 1 January 2027 (SGT)_

Umbrella card: `t_5c641698`. Stage cards: 1 MVP, 2 Tests, 3 Deploy, 4 Docs, 5 Polish.

**Mandate (Eddy):** a smart tool that identifies bottles and recyclables and whether
they are eligible for Singapore's BCRS (Beverage Container Return Scheme), including
SG Return 10-cent mark detection — lightweight, on-device processing.

**Live site:** https://can-return.vercel.app (Vercel project `can-return`,
`prj_x62ufpHnCqaPXkUYDruTBwQBHdyU`, team `kytosyns-projects`).
Repo: `Kytosyn/can-return`, checkout `/home/hermes/others/can-return`, `main`
at `2b0e5e9` (4 Sep 2026).

## Snapshot (verified 31 Dec 2026)

Live checks against https://can-return.vercel.app:

| Path | Result |
|---|---|
| `/` | 200, Vite bundle, `modulepreload` of the `tf-*.js` chunk on first paint |
| `/manifest.json` | 200 `application/json` |
| `/rvm-locations.json` | 200 `application/json`, 303,884 bytes |
| `/api/reports` | 200 `application/json` → `[]` |
| `/icons/icon-192.png`, `icon-512.png`, `icon-512-maskable.png`, `apple-touch-icon.png` | **200 `text/html` 1,109 bytes — SPA fallback, files do not exist** |
| `/icons/favicon.svg` | 200 `image/svg+xml` |

What exists and works today: React 18 + TypeScript + Vite PWA with Capacitor 6
config, unified camera scanner UI, manual barcode entry, eligibility verdict card,
nearby return-point map (Mapbox raster tiles when a token is set, Leaflet+OSM
fallback) and list with geo/postal sorting, RVM issue reporting (client +
`/api/reports` on Vercel Blob), 4 locales (en/zh/ms/ta) with a Settings switcher,
IndexedDB persistence, docs (`ARCHITECTURE.md`, `PRIVACY.md`, `README.md`).

## Current gaps

| # | Area | Gap (evidence in repo) | Stage |
|---|---|---|---|
| 1 | Eligibility data | `store.initDb` loads `getSampleDatabase()` — 6 invented barcodes (`8888001234567`…, `src/lib/eligibility/matcher.ts:92-147`) and saves them as the DB. No fetch or sync code exists, yet README / ARCHITECTURE / PRIVACY claim a daily bulk dataset sync. Every real product currently resolves to "not eligible" (not-in-DB). | 1 |
| 2 | Barcode scan | `UnifiedScanner.tsx:135-160` uses native `BarcodeDetector` only — no polyfill branch, so live scanning silently does nothing on iOS Safari even though `barcode-detector` (zxing-wasm) is a dependency and wired in `lib/barcode/scanner.ts` (unused by the UI). A new `BarcodeDetector` is also constructed on every ~100 ms tick. | 1 |
| 3 | Container identification | Reference embeddings are `Math.random()` vectors (`packaging-classifier.ts:178-204`), so output is meaningless. The rAF loop captures the initial `classifierState.ready = false` (stale closure: `startCamera` deps `[t]`, `startDetectionLoop` deps not propagated), so live classification never actually runs. | 1 |
| 4 | SG Return 10c mark | `detectDepositMark` is a shape/contrast heuristic with no lettering recognition. **Measured 1 Jan 2027** on 108 labelled fixtures (`fixtures/deposit-mark/`, 56 positive / 52 negative across 14 negative classes, `docs/DEPOSIT-MARK-ACCURACY.md`): at threshold 0.4 precision **0.533**, recall **1.000**, accuracy **0.546**, **49 of 52 negatives falsely flagged**; no threshold in 0.20–0.80 is a usable operating point. UI/docs now present it as an unreliable heuristic only (no "detected"/✅/confidence-% claims), `npm run measure:deposit` reproduces it and `analyze.test.ts` locks the counts. Remaining: a detector that reads the mark's lettering (t_217ba0fa / PR #7) and field-photo evaluation (fixtures are synthetic composites). | 1, 2, 5 |
| 5 | Scheme rules | `TRANSITION_END` is 30 Sep 2026 and the reason strings still say "until 30 Sep 2026" — dead branch as of today (31 Dec 2026). "Not in DB → not eligible" needs to be honest about dataset coverage post-transition. | 1 |
| 6 | PWA install | Manifest lists 3 PNG icons + `apple-touch-icon.png` that are not in `public/icons/` (only `favicon.svg` exists). Install prompt / home-screen icon is broken. Offline glob only caches existing files. | 1 |
| 7 | Engineering hygiene | No `package-lock.json` (non-reproducible installs), no test runner or tests, no lint/format config, no CI (`.github/` absent), no `LICENSE` file despite "MIT" in README. | 2, 4 |
| 8 | Map / return-point data | Service worker runtime cache matches `*.returnright.sg` but the code fetches `https://bts.bcrs.sg/api/v1/locations` (undocumented third-party endpoint, no SLA). README says "react-leaflet" (not a dependency). Postal filter uses only the first 2 digits; list silently truncates at 50. Mapbox token optional; fallback untested. | 1, 3, 4 |
| 9 | Reports | `/api/reports` uploads user-entered issue text to Vercel Blob but `docs/PRIVACY.md` says nothing leaves the device except bulk downloads. API has CORS `*`, trusts client-supplied `id`/`createdAt`, no rate limit; `confirmReport` never syncs. | 1, 4 |
| 10 | Weight | Live HTML preloads the TF.js + MobileNet chunk before any scan; classifier init should be on-demand for a "lightweight" tool. Bundle/LCP budgets unmeasured on mobile. | 5 |
| 11 | Theme / design / a11y | `index.html` hardcodes `class="dark"`. Decision (Eddy, 30 Dec 2026): follow `prefers-color-scheme`, dark default, no manual toggle; apply design system v1.2 (`--kyt-border-control` on `.kyt-btn--secondary`) in the next deploy-approved change. Hardcoded English in scanner overlay / report picker; locale key parity unverified (ta file is 24 KB vs en 9.6 KB). | 5 |
| 12 | Docs drift | README/ARCHITECTURE/PRIVACY describe sync, embeddings, map stack, and privacy in ways that no longer match the code; documented structure omits several components. | 4 |

## Stages and acceptance checks

### 1. MVP (`can-return: MVP`)
Close mandate gaps so every capability works end to end on a phone-sized viewport.

- Eligibility: verdicts come from a real, replaceable dataset loaded on-device (or the UI states clearly when only sample data is loaded); DB sync path exists with offline cache + versioning; barcode normalisation handles spaces, UPC-A↔EAN-13, check digit; post-transition rules correct as of 31 Dec 2026; verdict copy honest about "not in dataset".
- Barcode: manual entry and live scan work on Android Chrome **and** iOS Safari (polyfill path), detector instance cached, one eligibility lookup per scan.
- Container ID: returns a non-random material hint with confidence and BCRS hint, or is labelled experimental and hidden from the primary verdict until real reference embeddings exist; never blocks the verdict.
- SG Return mark: reports a mark-like pattern only as an explicitly unreliable heuristic hint (no "detected"/✅ claim, no percentage presented as confidence; the measured accuracy — precision 0.53, recall 1.00, 49/52 negatives flagged at threshold 0.4 — is stated in the UI and `docs/DEPOSIT-MARK-ACCURACY.md`), no overlapping passes, bounded per-pass time.
- Nearby: live return points with offline fallback, map renders without a Mapbox token, distance shown when located, postal search not silently truncated.
- PWA icons present, manifest valid, installable.
- `npm run build` (tsc + vite) passes; changes pushed to `Kytosyn/can-return`; deploy URL recorded.
- Exit: all checks above verified on a phone viewport; commit ids + deploy URL in the card completion.

### 2. Tests (`can-return: Tests`)
- `npm test` runs Vitest unit suites: eligibility verdict matrix (all branches, boundary 150 ml / 3000 ml, transition date injected), barcode normalisation, haversine/sort/postal/normalise location, deposit-mark detector against labelled positive/negative images with reported precision/recall, classifier similarity math, reports API validation.
- Playwright e2e on a phone viewport: manual entry → verdict, nearby list + postal search, offline fallback, report form → API.
- CI workflow (install from committed lockfile, typecheck, unit, build) runs on push/PR and is green.
- Exit: suite fails on an injected regression; thresholds documented; lockfile committed.

### 3. Deploy (`can-return: Deploy`)
- Documented, repeatable production deploy path (Vercel Git integration or CLI) and rollback step; no new paid add-ons.
- Required env vars listed in `.env.example` / docs without secret values (verify `VITE_MAPBOX_TOKEN` and Vercel Blob token state on the live project).
- Live post-deploy checks pass: `/`, `/manifest.json`, icons, `/rvm-locations.json`, `/api/reports` GET/POST, SPA rewrite does not shadow API/static files, upstream BCRS API shape verified or fallback proven.
- Exit: live URL serves the stage-1 build; checks recorded in the card.

### 4. Docs (`can-return: Docs`)
- README, ARCHITECTURE, PRIVACY reconciled with the code: data sources + attribution, limitations, privacy notice covers reports upload, structure matches files, MIT LICENSE file added.
- ROADMAP status updated per stage; "getting started / test / deploy" verified from a clean checkout.

### 5. Polish (`can-return: Polish`)
- Theme follows `prefers-color-scheme` (dark default, no manual toggle); design system v1.2 tokens applied in a deploy-approved change.
- Accessibility pass: contrast, focus states, labels, 44 px touch targets; i18n hardcoded strings removed and locale key parity checked.
- Performance: on-demand model load, throttled detector, measured mobile bundle/LCP budgets recorded.
- Reports API hardened (server-side id/timestamp, rate limit, disclosure); final readiness sign-off.

## Open decisions (need Eddy / COS)

1. **Dataset source** for BCRS-eligible products — **decided (Eddy, 1 Jan 2027, t_4817d629; delivered on t_c5be6986):** a curated starter list from public sources ships as the default registry. `public/bcrs-products.json` (v3, 46 entries) carries a barcode, product, producer, material, size, `sourceUrl` and `checkedAt` for every single-container plastic bottle checked against its NTUC FairPrice product page (method, inclusion rules and the full source table in `docs/STARTER-REGISTRY.md`); barcodes not on the list stay `uncertain`. Still open: widening coverage — cans and single water bottles need a public source that names the material (aluminium vs steel; PET/resin), which the retailer pages reached so far do not state.
2. **`bts.bcrs.sg`** (unofficial BCRS BTS endpoint powering Return Right) — **decided 1 Jan 2027 (CoS, card t_6eec2a69): snapshot-only.** The endpoint answered HTTP 403 (Azure Application Gateway) on every path from both egress points we can reach (CT100 and the Hermes web-extract egress) on 2026-12-31. `public/rvm-locations.json` (captured 2026-08-31T17:57:33Z, 1287 machines) is the only return-point source: the app makes no live return-point request, shows the snapshot's capture date and age instead of "updated today", and has a documented refresh path (`scripts/refresh-rvm-snapshot.mjs`, see `docs/ARCHITECTURE.md` → "Return-point snapshot"). Revisit only if a working live source is verified from a Singapore network.
3. **Mapbox** token: keep optional with Leaflet fallback, or go Leaflet-only to stay keyless and lighter?
4. **Reports feature**: keep with privacy disclosure, or hide for MVP (outside the mandate)?
5. **Reference images** for SG Return mark and container material: the SG Return mark now has a labelled fixture set (108 synthetic composites of the public bcrs.sg mark artwork + hard negatives, `fixtures/deposit-mark/`); real **field photos** of containers in hand are still needed to validate the detector outside synthetic frames. Container-material reference photos are still needed for the classifier.
