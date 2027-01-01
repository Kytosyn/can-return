# Can Return?

**Check if your drink container carries a 10-cent BCRS deposit — and find the nearest return machine in Singapore.**

Singapore's Beverage Container Return Scheme (BCRS) launches 1 April 2026.
Consumers pay a 10-cent deposit on eligible plastic (PET, HDPE, PP and other
plastics) and metal (aluminium, steel) containers (150ml–3L) and reclaim it at
Return Right reverse vending machines. Glass, beverage cartons and pouches are
not covered.

**Can Return?** helps you instantly check whether a container is eligible, and
finds the nearest RVM to return it.

## Features

- **Barcode scan** — point your camera at the barcode, get an instant verdict.
  Runs entirely on-device; no image ever leaves your phone. The verdict comes
  from the product registry on the device (below).
- **Shipped starter registry (Settings)** — `public/bcrs-products.json` ships a
  curated starter list of 46 BCRS-eligible plastic bottles (barcode, product,
  material, size, source URL and date checked on every row; method and source
  table in `docs/STARTER-REGISTRY.md`) and is loaded automatically on first
  launch. A barcode that is not on the list stays "uncertain" and points you at
  the SG Return Deposit Mark — never "not eligible". You can also replace the
  list with your own registry `.json` file (version 2 or higher, `entries[]`)
  in **Settings → Load product registry**: the file is validated, refused if it
  has no products, duplicate GTINs, invalid JSON or a version below 2 (leaving
  the current registry untouched), and otherwise stored on your device only and
  used for every lookup.
- **Manual entry** — type the barcode number if you prefer or camera isn't
  available.
- **Container identification (experimental)** — snap or upload a photo to get a
  rough packaging guess from an on-device AI model (MobileNet v2, pretrained
  ImageNet labels). Labelled experimental; it never changes the eligibility
  verdict. Only the model's **top-1** label counts, and only when it is one of
  the 6 mapped ImageNet classes at ≥ 15% probability. ImageNet has no
  drinks-can class, so a drinks can cannot be identified. Use the barcode for
  eligibility.
- **10c Deposit Mark check (artwork template match)** — the live scanner and
  the "10c Mark" tab match the frame against the SG Return 10c mark's own
  artwork (the three-arrow ring plus the "10c / SG / RETURN" lettering) at
  multiple sizes and rotations, and require both a whole-mark match and an
  inner-lettering match. Measured on two labelled sets (168 frames total):
  calibration set (`fixtures/deposit-mark/`, 56 with the mark, 52 without)
  precision 1.00, recall 1.00, false-positive rate 0.00; separate held-out set
  (`fixtures/deposit-mark-heldout/`, 30 with, 30 without — perspective and
  cylindrical warps, lighting/glare, motion/defocus blur, grain, JPEG-style
  blocks, dark/silver labels, a fresh negative suite) precision 0.97, recall
  0.93, false-positive rate 0.03. `npm run check:deposit` and the Vitest
  accuracy gate fail if precision < 0.90, recall < 0.80 or FPR > 0.10 on
  either set. A visual match is still not proof of deposit — the barcode is
  the authoritative eligibility signal and the visual result never changes an
  eligibility verdict. Numbers, datasets and method:
  `docs/DEPOSIT-MARK-ACCURACY.md`; reproduce with `npm run measure:deposit`.
- **Three verdicts** — Eligible / Not eligible / Not yet registered (uncertain),
  with clear explanations including the transition period (Apr–Sep 2026).
- **Nearby return points** — map and list of Return Right machines, sorted by
  distance or postal code. The list works offline from a bundled snapshot
  (`/rvm-locations.json`, captured 31 Aug 2026) — the app makes no live
  return-point request, and the list header shows the snapshot's capture date
  and age. The map tiles are fetched live from CARTO.
- **Redemption guidance** — how to use DBS PayLah! QR or EZ-Link at the machine.
- **Privacy-first** — no account, no cookies, no analytics, no data uploaded.
  Scans, photos and local data stay on your device; what does leave it is
  disclosed in `docs/PRIVACY.md`: opt-in shared reports, the MobileNet model
  download from Google when the camera starts or Identify opens, and CARTO map tiles for the
  Nearby map. Delete all local data with one tap.
- **Four languages** — English, Chinese, Malay and Tamil, auto-detected from
  the browser and switchable in Settings; `src/i18n/locales.test.ts` fails CI
  if the locale files drift apart.
- **Follows the device colour scheme** — dark by default, light when the device
  prefers light, no manual toggle (the palette is CSS variables in
  `src/theme-vars.css`; see `docs/ACCESSIBILITY.md`). Accessibility and weight
  are enforced: axe-core WCAG 2.0/2.1/2.2 A+AA clean in both themes, 44 px
  targets, and `npm run check:bundle` budgets the first paint (the 1.95 MB
  classifier chunk and the Leaflet map chunk load on demand).

## What Identify (experimental) can and cannot recognise

Identify runs MobileNet v2 locally on pretrained ImageNet-1k weights and maps
only these 6 ImageNet class names to a packaging category
(`src/lib/classifier/packaging-classifier.ts`):

| ImageNet-1k label | Category | Material hint |
|---|---|---|
| `beer bottle` | `bottle/glass` | glass |
| `wine bottle` | `bottle/glass` | glass |
| `pop bottle, soda bottle` | `bottle/plastic` | pet |
| `water bottle` | `bottle/plastic` | pet |
| `milk can` | `can/steel` | steel |
| `carton` | `packet/tetrapak` | other |

- **Top-1 only.** A result is `matched` only when the model's top-1 label is
  one of those 6 classes and its probability is ≥ 15%
  (`CONFIDENT_MATCH_PROBABILITY`). A mapped label lower in the top-10 is never
  a match — MobileNet's top-10 on an ordinary photo almost always contains
  "water bottle" or "beer bottle" somewhere in the 3–10% band. The top 3
  mapped labels and the raw top-10 are still shown for transparency.
- **Probabilities are pretrained ImageNet probabilities, not calibrated
  container probabilities.** A 40% "water bottle" means 40% that the image is
  the ImageNet class, not 40% certainty about the container in your hand. The
  15% bar is uncalibrated (tracked for replacement by a fixture measurement,
  `t_e2acc0c7`) until labelled container photos are measured.
- **A drinks can cannot be identified.** ImageNet-1k has no drinks-can class,
  so an aluminium drinks can will normally come back "No confident container
  match". `milk can` is the only can class and maps to `can/steel`. There is
  no `can/aluminium` category: it was removed because no ImageNet class could
  ever reach it.
- **`npm run check:classifier-map`** guards the map: it fails if any
  `PackagingCategory` has no source ImageNet class, or if an ImageNet class
  contradicts its category's material (two classes with contradictory
  materials cannot share a category). It runs in CI.
- **Never an eligibility verdict.** Identify carries no BCRS eligibility field.
  Scan the barcode or check the SG Return deposit mark.

## Tech Stack

- **React 18** + **TypeScript** + **Vite**
- **Tailwind CSS** for styling
- **Zustand** for state management
- **BarcodeDetector API** (native) + **barcode-detector** polyfill (zxing-wasm,
  `/zxing_reader.wasm` served from this app — no third-party CDN)
- **TensorFlow.js** + **MobileNet v2** for on-device container type classification
- **Leaflet** (used directly, no react-leaflet) with keyless CARTO `dark_all` raster tiles for maps
- **Capacitor 6** config for Android/iOS native wrappers (`android/` and `ios/`
  are gitignored; no native build is published — the PWA is the shipped surface)
- **idb-keyval** for IndexedDB persistence
- **vite-plugin-pwa** for service worker and offline support
- **Vitest** (unit) + **Playwright** (end-to-end) for tests; data sources and
  attribution are listed in [`docs/DATA-SOURCES.md`](docs/DATA-SOURCES.md)

## Getting Started

Requires Node 22 or newer (CI uses Node 22; verified on Node 26.15 / npm 12).
A clean checkout needs only `npm ci` — no environment variables, no API keys.

```bash
# Install dependencies from the committed lockfile
npm ci

# Start dev server
npm run dev

# Build for production
npm run build

# Run unit tests (Vitest: GTIN, eligibility matcher incl. PP/HDPE regression
# matrix, registry sync/import, postal filter, i18n parity, deposit-mark
# accuracy gate on the calibration + held-out fixture sets, reports store)
npm test

# Headless-browser checks (Playwright + Chromium on a 390x844 phone viewport):
# manual entry -> verdicts, registry import/refusal, nearby list + postal
# search + Leaflet/CARTO map, offline snapshot fallback, the RVM report form ->
# /api/reports, the live scanner (barcode + SG Return 10c mark) driven by
# Chromium's fake camera fed with generated Y4M frames, and the polish suite:
# colour scheme swap, axe-core (WCAG 2.0/2.1/2.2 A+AA) in dark and light, first
# paint requests + LCP budget, and an offline run through the service worker.
# Builds first, then serves the production build on 127.0.0.1:4823. External
# requests (CARTO tiles, /api/reports, the MobileNet model download) are
# stubbed per test. On a new machine: npx playwright install chromium
npm run test:e2e

# Measure the SG Return deposit-mark detector's accuracy on both labelled sets
# (confusion matrix, threshold sweep, worst errors, per-class tables)
npm run measure:deposit

# CI accuracy gate: exit 1 unless precision >= 0.90, recall >= 0.80 and
# false-positive rate <= 0.10 on BOTH sets (same checks as analyze.test.ts)
npm run check:deposit

# Regenerate the labelled fixtures byte-identically from fixtures/.../source
npm run fixtures:deposit      # calibration set
npm run fixtures:heldout      # separate held-out set

# Regenerate the detector's embedded mark template from the artwork fixture
npm run gen:mark-template
npm run check:mark-template   # verify the committed template is up to date

# Regenerate the theme colour layer (src/theme-vars.css) from the palette
npm run gen:theme-vars
npm run check:theme-vars      # verify the committed CSS is up to date

# Bundle + precache budgets, after a build: no classifier/map modulepreload on
# first paint, entry JS <= 400 KiB raw / 140 KiB gzip, CSS <= 60 KiB, precache
# <= 2,200 KiB without the classifier chunk and with the offline essentials
npm run build && npm run check:bundle

# Benchmark one analysis pass (worst-case frame must stay under 250 ms)
npm run bench:deposit

# Preview production build (http://127.0.0.1:4173)
npm run preview

# Verify the live deploy (content types, manifest icons, data files, API)
# Defaults to https://can-return.vercel.app; pass another base URL to override
npm run check:live
npm run check:live -- https://your-preview.vercel.app

# Verify the hardened /api/reports endpoint against the live API
npm run check:reports-api

# Verify that a user-loaded registry turns barcode confirmation on (offline fixture)
npm run check:registry

# Guard the ImageNet label -> packaging category map (no model, no DOM)
npm run check:classifier-map
```

Verified on this branch (Node 26.15.1 / npm 12): `npm test` 13 files / 235
passed (169 app tests + 66 theme-contrast assertions), `npm run
check:theme-vars`, `npm run check:mark-template`, `npm run check:deposit`,
`npm run check:classifier-map` and `npm run check:registry` (49 passed) all
pass, `npm run build` succeeds, `npm run check:bundle` passes 12 of 12
asserts (first paint = entry 376.11 KiB raw / 117.80 KiB gzip + 42.17 KiB CSS,
modulepreload 0.67 KiB, the 1,907.98 KiB classifier chunk is on demand and not
precached, precache ~2.1 MiB), and `npm run test:e2e` passes 42 checks after
`npx playwright install chromium`.

`npm run check:live` asserts statuses, content types and payloads. `vercel.json`
rewrites only the app routes (`/`, `/nearby`, `/settings`) to `/index.html`, so an
unknown path or a missing asset is a real 404 (served with the noindex
`public/404.html`) instead of a `200` app shell. The script fails if an asset
(app icons, favicon, `/rvm-locations.json`, anything referenced by `index.html`)
does not come back with its real content type, if `/api/reports` is not the JSON
API, if `/robots.txt` or `/sitemap.xml` is missing, or if an unknown path answers
with the app shell. For the return-point snapshot it also asserts
`/rvm-locations.json` carries a valid `scrapedAt` timestamp and that
`count === locations.length`. Deploy path, env vars, and rollback are in
[`docs/DEPLOY.md`](docs/DEPLOY.md).

CI (`.github/workflows/ci.yml`) runs `npm ci`, `npm test`,
`npm run check:classifier-map`, `npm run check:mark-template`,
`npm run check:theme-vars`, `npm run check:deposit` (the deposit-mark accuracy
gate on both labelled sets), `npm run build`, `npm run check:bundle` (bundle
and precache budgets) and `npx playwright test` (the end-to-end suite) on every
pull request. On a
push to `main`, the `post-deploy` job waits for Vercel's production deployment
of that commit (GitHub Deployments API, environment `Production`) to report
success, then runs `npm run check:live` against
https://can-return.vercel.app.

```bash
# Verify the hardened /api/reports endpoint (same-origin, server ids, rate limit)
npm run check:reports-api
```

`npm run check:reports-api` posts a few `check-api-test` reports to the live
API and checks: GET has no wildcard CORS, cross-origin and Origin-less POSTs
are rejected (403), client-supplied `id`/`createdAt` are ignored, the
description is capped at 200 chars, an invalid issue is rejected (400), and
repeated posts eventually return 429 with `Retry-After`. Reports it creates are
pruned after 7 days. `docs/API.md` documents the storage model, the 7-day
prune, the 2000-report cap, the per-instance rate limit and the residual
lost-update risk of keeping all reports in one Blob file.

`npm run check:registry` runs the real eligibility code against a 3-entry
fixture registry with synthetic test-only GTINs: PET 500 ml and aluminium 330 ml
come back `eligible`, glass 500 ml comes back `not_eligible` /
`excluded_material`, the same GTIN matches whether it is printed as EAN-13,
UPC-A or GTIN-14, and the empty seed (`entries: []`), invalid JSON, version < 2,
no-valid-rows and duplicate-GTIN files are all refused without touching the
registry already installed; a daily sync that fetches the empty seed leaves a
loaded registry in place. Nothing in this fixture is shipped — the bundled
`public/bcrs-products.json` is the curated starter list documented in
`docs/STARTER-REGISTRY.md` (46 entries, each with its source URL and check
date), and `src/lib/eligibility/shipped-registry.test.ts` covers it: every
shipped row validates and confirms `eligible`, every row has a FairPrice source
URL and `checkedAt`, a fresh install syncs the file and confirms a listed
barcode, and barcodes not on the list (including real BCRS products left out of
the starter list) stay `uncertain`.

`npm run check:classifier-map` parses the classifier sources and fails if any
`PackagingCategory` has no source ImageNet class, or if an ImageNet class
contradicts the material of the category it maps to (so two classes with
contradictory materials can never share a category).

```bash
# Refresh the bundled Return Right snapshot (public/rvm-locations.json)
npm run refresh:rvm
# Import a machine list captured from a Singapore network
npm run refresh:rvm -- --file ~/bts-locations.json
```

`npm run refresh:rvm` is the documented refresh path for the return-point
snapshot described in `docs/ARCHITECTURE.md` → "Return-point snapshot". With no
arguments it probes the BCRS BTS endpoint; from CT100 that is HTTP 403, so the
script exits 1 and tells you to import a `--file` export captured on a Singapore
network instead (it accepts the API response, an existing snapshot, or a plain
array, and rejects invalid rows, duplicate ids or fewer than 1000 machines).

### Capacitor (Android/iOS)

```bash
# Build the web app, then sync to native projects
npm run build
npx cap sync

# Open in Android Studio
npm run cap:android

# Open in Xcode
npm run cap:ios
```

## Project Structure

```
src/
├── main.tsx                      # Entry point: i18n, CSS, React root
├── App.tsx                       # RouterProvider + registry init (initDb)
├── router.tsx                    # Routes: /, /nearby, /settings, * -> NotFoundPage
├── router.test.ts                # routes <-> vercel.json rewrites <-> crawler files
├── store.ts                      # Zustand store (registry, scans, classifier, nearby)
├── index.css                     # Tailwind base styles
├── i18n/
│   ├── index.ts                  # i18next setup (en/zh/ms/ta, browser detect, saved choice)
│   ├── locales.test.ts           # key-parity gate across the four locale files
│   └── locales/{en,zh,ms,ta}.json
├── lib/
│   ├── index.ts                  # Re-exports library modules
│   ├── barcode/
│   │   ├── gtin.ts, gtin.test.ts # GTIN normalisation (EAN/UPC/GTIN-14, check digit)
│   │   ├── scanner.ts            # Cached detector: native BarcodeDetector or zxing-wasm polyfill
│   │   └── types.ts
│   ├── classifier/
│   │   ├── packaging-classifier.ts, packaging-classifier.test.ts  # MobileNet v2 + ImageNet top-1 map
│   │   └── types.ts
│   ├── deposit-mark/
│   │   ├── analyze.ts, analyze.test.ts   # NCC artwork + lettering match; accuracy gate
│   │   ├── detector.ts                   # Frame -> RGBA -> analyze (DOM side)
│   │   ├── mark-template.ts              # Embedded mark ink-coverage bitmap (generated)
│   │   └── types.ts, pngjs.d.ts
│   ├── eligibility/
│   │   ├── matcher.ts, matcher.test.ts   # Verdict engine (verdict matrix, 150 ml–3 L bounds)
│   │   ├── sync.ts, sync.test.ts         # Registry fetch/cache/validate/install
│   │   ├── import.ts                     # User-loaded registry file (Settings import)
│   │   ├── shipped-registry.test.ts      # Guards public/bcrs-products.json
│   │   └── types.ts
│   ├── reports/                          # RVM reports: device store, opt-in consent, /api client
│   │   └── service.ts, consent.ts, types.ts
│   ├── return-points/
│   │   ├── service.ts, service.test.ts   # Snapshot parse, status/date helpers, postal filter, sort
│   │   └── types.ts
│   ├── scanner/lock.ts, lock.test.ts     # One barcode at a time, 3 s release
│   └── storage/local.ts                  # IndexedDB persistence (bcrs:* keys)
├── theme-vars.css                       # GENERATED palette: :root dark, @media (prefers-color-scheme: light)
├── theme/theme-contrast.test.ts          # 66 WCAG contrast assertions, both themes
├── components/
│   ├── ui/Button.tsx, Layout.tsx         # Shell with bottom nav (lazy routes + Suspense)
│   ├── scanner/
│   │   ├── UnifiedScanner.tsx            # Live camera: barcode + deposit mark + classifier
│   │   ├── ManualEntry.tsx, BarcodeScanner.tsx
│   │   ├── DepositMarkScanner.tsx        # "10c Mark" tab
│   │   └── PackageScanner.tsx            # "Identify (experimental)" tab
│   ├── results/EligibilityResult.tsx, DepositMarkResult.tsx, ClassificationResult.tsx
│   ├── reports/ReportForm.tsx
│   ├── map/ReturnPointMap.tsx            # Leaflet + CARTO tiles
│   └── privacy/PrivacyNotice.tsx
└── pages/
    ├── ScanPage.tsx              # Camera scan / manual entry / identify
    ├── NearbyPage.tsx            # Map + list of return points
    ├── SettingsPage.tsx          # Language, privacy, reports opt-in, delete data, registry, about
    └── NotFoundPage.tsx          # In-app 404 (noindex)

api/
├── reports.ts                    # Vercel serverless function: GET/POST/OPTIONS /api/reports
├── reports.test.ts               # Validation, rate limit, conditional-write concurrency simulation
└── reports.store.test.ts

public/
├── bcrs-products.json            # Curated starter registry (v3, 46 sourced entries; docs/STARTER-REGISTRY.md)
├── rvm-locations.json            # Bundled Return Right snapshot (captured 2026-08-31T17:57:33Z, 1287 machines)
├── manifest.json                 # PWA manifest
├── 404.html                      # Static 404 page (noindex), served by Vercel for unknown paths
├── robots.txt, sitemap.xml       # Crawler files (API disallowed)
├── zxing_reader.wasm             # zxing-wasm reader served same-origin (no CDN)
└── icons/                        # icon-192.png, icon-512.png, icon-512-maskable.png, apple-touch-icon.png, favicon.svg

scripts/                          # Runnable checks and fixture tools (npm run check:*, measure:*, fixtures:*)
├── check-live.mjs                # Live deploy assertions (status, content type, payload shape)
├── check-reports-api.mjs         # Live /api/reports checks (CORS, ids, cap, 429)
├── check-registry-import.mjs/.ts # Offline registry-import checks (fixture GTINs)
├── check-classifier-map.mjs      # ImageNet label -> category map guard
├── measure-deposit-mark.mjs      # Confusion matrix / sweep (measure:deposit, check:deposit)
├── bench-deposit-mark.mjs        # One-pass timing budget
├── gen-mark-template.mjs         # Regenerate/verify src/lib/deposit-mark/mark-template.ts
├── gen-theme-vars.mjs            # Regenerate/verify src/theme-vars.css (gen:theme-vars, check:theme-vars)
├── check-bundle.mjs              # Bundle + precache budgets after a build (check:bundle)
├── make-mark-fixtures.mjs        # Regenerate calibration fixtures
├── make-heldout-fixtures.mjs     # Regenerate held-out fixtures
└── refresh-rvm-snapshot.mjs      # Refresh/import public/rvm-locations.json

fixtures/
├── deposit-mark/                 # 108 labelled frames (56 pos / 52 neg) + manifest.json + source/
│                                 # calibration set for npm run measure:deposit and analyze.test.ts
└── deposit-mark-heldout/         # 60 held-out frames (30 pos / 30 neg): warps, lighting, camera
                                  # artifacts, print contexts + fresh negatives; same artwork source

e2e/                              # Playwright end-to-end suite (npm run test:e2e)
├── global-setup.ts               # writes the fake-camera Y4M frames to e2e/.media (gitignored)
├── helpers/                      # Y4M + EAN-13 media builder, network stubs, snapshot expectations
├── camera-scan.spec.ts           # live scanner: barcode verdicts + SG Return 10c mark (fake camera)
├── manual-entry.spec.ts          # manual barcode entry -> eligible / uncertain / invalid
├── nearby.spec.ts                # snapshot list + map, postal search, offline fallback, distance sort
├── reports.spec.ts               # report form -> device save, opt-in upload, failure states
├── settings.spec.ts              # starter registry panel, registry import/refusal, language, delete data
├── polish.spec.ts                # colour scheme swap, axe-core (dark + light), first paint + LCP, offline SW run
└── not-found.spec.ts             # unknown path renders the in-app 404
playwright.config.ts              # 390x844 phone viewport, vite preview webServer, route stubs

docs/
├── ACCESSIBILITY.md              # Device colour scheme, WCAG audit, bundle + offline budgets
├── ARCHITECTURE.md               # Architecture diagram, data flow, design decisions
├── API.md                        # /api/reports: storage, limits, concurrency risk
├── DATA-SOURCES.md               # Data sources, attribution and third-party licences
├── DEPLOY.md                     # Deploy path, env vars, routing, rollback
├── DEPOSIT-MARK-ACCURACY.md      # SG Return detector: dataset, counts, precision/recall, false positives
├── PRIVACY.md                    # Full privacy notice (plain language)
├── ROADMAP.md                    # Stage status, verified snapshot and open gaps
└── STARTER-REGISTRY.md           # How the 46 starter-registry rows were sourced and checked

LICENSE                           # MIT
.env.example                      # Env var reference (no secrets; none required at build time)
vercel.json                       # Build command, output dir, explicit SPA rewrites
.github/workflows/ci.yml          # Unit + gates + build + e2e on PRs; post-deploy check:live on main
```

## Privacy

This app is designed for privacy by default:

- Barcode decoding happens entirely on your device.
- No barcode or photo is ever sent to a server. Your location is not sent to
  our server; when you grant location permission the map centres on you, so
  the CARTO tile requests for that area go to CARTO (see `docs/PRIVACY.md`).
- Third-party requests: the MobileNet v2 model files are fetched once from
  `storage.googleapis.com` (Google) when the camera starts or Identify opens, and the Nearby
  map fetches raster tiles from `basemaps.cartocdn.com` (CARTO). Both carry
  your IP address and are listed in `docs/PRIVACY.md` and the in-app privacy
  notice.
- The product registry is a static JSON file served from this same site
  (`/bcrs-products.json`, the curated starter list) — the app re-reads it after
  24 hours and caches it on-device; no barcode is ever transmitted. A registry
  you load from a file (Settings → Load product registry) is read on-device,
  stored only on your device and never uploaded.
- RVM issue reports are saved on your device first. Sharing a report with the
  public community board is opt-in (Settings → Share reports, off by default)
  and needs a confirmation tap for each report; shared reports are anonymous
  (machine ID, issue type, optional text up to 200 chars) and expire after
  7 days. Nothing you write is uploaded silently.
- No accounts, cookies, analytics, or ad SDKs.
- Full details in `docs/PRIVACY.md` and the in-app Settings → Privacy Notice.
  Data sources and attribution are listed in `docs/DATA-SOURCES.md`.

## License

MIT — see [`LICENSE`](LICENSE). Can Return? is an independent tool, not
affiliated with NEA Singapore, the BCRS operator, or Return Right.
