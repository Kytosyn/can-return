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
  stored on your device only and used for every lookup.
- **Manual entry** — type the barcode number if you prefer or camera isn't
  available.
- **Container identification (experimental)** — snap or upload a photo to get a
  rough packaging guess from an on-device AI model (MobileNet v2, pretrained
  ImageNet labels). Labelled experimental; it never changes the eligibility
  verdict and cannot recognise most cans. Use the barcode for eligibility.
- **10c Deposit Mark check (heuristic suggestion)** — the live scanner suggests
  whether the circular "10c SG Return" mark is visible. Shown as "Suggested —
  not proof of deposit"; uncalibrated heuristic, not a verdict.
- **Three verdicts** — Eligible / Not eligible / Not yet registered (uncertain),
  with clear explanations including the transition period (Apr–Sep 2026).
- **Nearby return points** — map and list of Return Right machines, sorted by
  distance or postal code. Works offline from a bundled snapshot
  (`/rvm-locations.json`, captured 31 Aug 2026) — the app makes no live
  return-point request, and the list header shows the snapshot's capture date
  and age.
- **Redemption guidance** — how to use DBS PayLah! QR or EZ-Link at the machine.
- **Full privacy** — no account, no cookies, no data uploaded. Delete all local
  data with one tap.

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
`index.html`) does not come back with its real content type. For the
return-point snapshot it also asserts `/rvm-locations.json` carries a valid
`scrapedAt` timestamp and that `count === locations.length`.

CI (`.github/workflows/ci.yml`) runs `npm ci`, `npm test` and `npm run build` on
every pull request. On a push to `main`, the `post-deploy` job waits for Vercel's
production deployment of that commit (GitHub Deployments API, environment
`Production`) to report success, then runs `npm run check:live` against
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
pruned after 7 days.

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
`public/bcrs-products.json` stays the empty seed.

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
│   │   ├── service.ts       # Snapshot load, status/date helpers, sorting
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
├── rvm-locations.json        # Bundled Return Right snapshot (captured 2026-08-31T17:57:33Z)
├── manifest.json             # PWA manifest
└── icons/                    # App icons (192, 512, maskable)

docs/
├── ARCHITECTURE.md           # Architecture diagram + design decisions
└── PRIVACY.md                # Full privacy notice (plain language)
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
