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
  Runs entirely on-device; no image ever leaves your phone. Setting what the
  verdict can say is the registry (below).
- **Load product registry (Settings)** — barcode confirmation needs a list of
  registered products, and no bulk BCRS registry is public, so the bundled
  `public/bcrs-products.json` is an empty seed: without a registry, every scan
  answers "uncertain — no registry installed" and points you at the SG Return
  Deposit Mark. Pick a registry `.json` file (version 2 or higher, `entries[]`)
  in **Settings → Load product registry** to turn confirmation on: the file is
  validated, refused if it has no products, duplicate GTINs, invalid JSON or a
  version below 2 (leaving the current registry untouched), and otherwise
  stored on your device only and used for every lookup. Start from
  `examples/registry.sample.json` — a 4-entry file with synthetic test-only
  GTINs that is not shipped in the app — and check your own file with
  `npm run validate:registry -- <path>` before loading it on a phone.
- **Manual entry** — type the barcode number if you prefer or camera isn't
  available.
- **Container identification (experimental)** — snap or upload a photo to get a
  rough packaging guess from an on-device AI model (MobileNet v2, pretrained
  ImageNet labels). Labelled experimental; it never changes the eligibility
  verdict. Only the model's **top-1** label counts, and only when it is one of
  the 6 mapped ImageNet classes at ≥ 15% probability. ImageNet has no
  drinks-can class, so a drinks can cannot be identified. Use the barcode for
  eligibility.
- **10c Deposit Mark check (heuristic suggestion)** — the live scanner suggests
  whether the circular "10c SG Return" mark is visible. Shown as "Suggested —
  not proof of deposit"; uncalibrated heuristic, not a verdict.
- **Three verdicts** — Eligible / Not eligible / Not yet registered (uncertain),
  with clear explanations including the transition period (Apr–Sep 2026).
- **Nearby return points** — map and list of Return Right machines, sorted by
  distance or postal code. Works offline with cached data.
- **Redemption guidance** — how to use DBS PayLah! QR or EZ-Link at the machine.
- **Full privacy** — no account, no cookies, no data uploaded. Delete all local
  data with one tap.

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
- **BarcodeDetector API** (native) + **barcode-detector** polyfill (zxing-wasm)
- **TensorFlow.js** + **MobileNet v2** for on-device container type classification
- **Leaflet** (used directly, no react-leaflet) with keyless CARTO `dark_all` raster tiles for maps
- **Capacitor 6** for Android/iOS native wrappers
- **idb-keyval** for IndexedDB persistence
- **vite-plugin-pwa** for service worker and offline support

## Getting Started

```bash
# Install dependencies
npm install

# Start dev server
npm run dev

# Build for production
npm run build

# Run unit tests (Vitest: GTIN, eligibility matcher, registry sync, postal filter)
npm test

# Preview production build
npm run preview

# Verify the live deploy (content types, manifest icons, data files, API)
# Defaults to https://can-return.vercel.app; pass another base URL to override
npm run check:live
npm run check:live -- https://your-preview.vercel.app
```

`npm run check:live` asserts content types and payloads, not just HTTP status
codes. `vercel.json` rewrites every unknown path to `/index.html`, so a missing
asset still answers `200 text/html`; this script fails if any asset (app icons,
favicon, `/rvm-locations.json`, `/api/reports`, or anything referenced by
`index.html`) does not come back with its real content type.

CI (`.github/workflows/ci.yml`) runs `npm ci`, `npm test`,
`npm run check:classifier-map` and `npm run build` on every pull request. On a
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

```bash
# Check that a user-loaded registry turns barcode confirmation on (offline, fixture)
npm run check:registry
```

`npm run check:registry` runs the real eligibility code against a 3-entry
fixture registry with synthetic test-only GTINs: PET 500 ml and aluminium 330 ml
come back `eligible`, glass 500 ml comes back `not_eligible` /
`excluded_material`, the same GTIN matches whether it is printed as EAN-13,
UPC-A or GTIN-14, and the empty seed (`entries: []`), invalid JSON, version < 2,
no-valid-rows and duplicate-GTIN files are all refused without touching the
registry already installed; a daily sync that fetches the empty seed leaves a
loaded registry in place. Nothing in the fixture is shipped —
`public/bcrs-products.json` stays the empty seed. It stays the offline
regression test for the import, scan and sync logic.

```bash
# Validate one registry file with the parser Settings → Load product registry uses
npm run validate:registry -- examples/registry.sample.json
```

`npm run validate:registry -- <path>` runs the real `parseRegistryFile()` on a
file you name (same esbuild-bundle pattern as `check:registry`, no new
dependencies) and prints the entry count, invalid-row count, `version` and
`source`, exiting 0. A refused file prints the refusal code and message (for
example `duplicate_gtins`, or `no_products` for `entries: []`) and exits 1.
`examples/registry.sample.json` is a 4-entry version-2 example — synthetic
test-only GTINs with valid check digits, `source: "example — synthetic data,
not real products"` — kept outside `public/` so it is never bundled into the
app or the service worker precache.

```bash
# Guard the ImageNet label -> packaging category map (no model, no DOM)
npm run check:classifier-map
```

`npm run check:classifier-map` parses the classifier sources and fails if any
`PackagingCategory` has no source ImageNet class, or if an ImageNet class
contradicts the material of the category it maps to (so two classes with
contradictory materials can never share a category).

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
├── main.tsx                 # Entry point
├── App.tsx                  # Root component, initialises DB
├── router.tsx               # Route definitions
├── store.ts                 # Zustand global store
├── index.css                # Tailwind base styles
├── lib/
│   ├── index.ts             # Re-exports all library modules
│   ├── barcode/
│   │   ├── scanner.ts       # Camera + image barcode decoding
│   │   └── types.ts
│   ├── eligibility/
│   │   ├── matcher.ts       # Client-side eligibility engine
│   │   ├── sync.ts          # Registry validation, sync, install
│   │   ├── import.ts        # User-loaded registry file (Settings import)
│   │   └── types.ts
│   ├── return-points/
│   │   ├── service.ts       # API fetch, geolocation, sorting
│   │   └── types.ts
│   └── storage/
│       └── local.ts         # IndexedDB persistence layer
├── components/
│   ├── ui/
│   │   ├── Button.tsx
│   │   └── Layout.tsx       # Shell with bottom nav
│   ├── scanner/
│   │   ├── BarcodeScanner.tsx
│   │   └── ManualEntry.tsx
│   ├── results/
│   │   └── EligibilityResult.tsx
│   ├── map/
│   │   └── ReturnPointMap.tsx
│   └── privacy/
│       └── PrivacyNotice.tsx
└── pages/
    ├── ScanPage.tsx          # Camera scan / manual entry
    ├── NearbyPage.tsx        # Map + list of return points
    └── SettingsPage.tsx      # Privacy notice, delete data, about

public/
├── bcrs-products.json        # Empty seed registry (barcode confirmation needs a loaded registry)
├── manifest.json             # PWA manifest
└── icons/                    # App icons (192, 512, maskable)

docs/
├── ARCHITECTURE.md           # Architecture diagram + design decisions
├── API.md                    # /api/reports: storage, limits, concurrency risk
└── PRIVACY.md                # Full privacy notice (plain language)

examples/
└── registry.sample.json      # Example registry file for Settings → Load product registry (synthetic data)
```

## Privacy

This app is designed for privacy by default:

- Barcode decoding happens entirely on your device.
- No barcode, photo, or location data is ever sent to a server.
- The eligibility database is synced as a bulk file once per day — individual
  scans are never transmitted. A registry you load from a file (Settings → Load
  product registry) is read on-device, stored only on your device and never
  uploaded.
- RVM issue reports are saved on your device first. Sharing a report with the
  public community board is opt-in (Settings → Share reports, off by default)
  and needs a confirmation tap for each report; shared reports are anonymous
  (machine ID, issue type, optional text up to 200 chars) and expire after
  7 days. Nothing is uploaded silently.
- No accounts, cookies, analytics, or ad SDKs.
- Full details in `docs/PRIVACY.md` and the in-app Settings → Privacy Notice.

## License

MIT
