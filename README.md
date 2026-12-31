# Can Return?

**Check if your drink container carries a 10-cent BCRS deposit — and find the nearest return machine in Singapore.**

Singapore's Beverage Container Return Scheme (BCRS) launches 1 April 2026.
Consumers pay a 10-cent deposit on eligible PET plastic, aluminium, and steel
containers (150ml–3L) and reclaim it at Return Right reverse vending machines.

**Can Return?** helps you instantly check whether a container is eligible, and
finds the nearest RVM to return it.

## Features

- **Barcode scan** — point your camera at the barcode, get an instant verdict.
  Runs entirely on-device; no image ever leaves your phone.
- **Manual entry** — type the barcode number if you prefer or camera isn't
  available.
- **Container identification (experimental)** — snap or upload a photo to get a
  rough packaging guess from an on-device AI model (MobileNet v2, pretrained
  ImageNet labels). Labelled experimental; it never changes the eligibility
  verdict and cannot recognise most cans. Use the barcode for eligibility.
- **10c Deposit Mark check (text-verified)** — the live scanner reads the
  mark's own lettering ("10c" / "SG Return") inside a circular candidate with
  an on-device, asset-free template matcher. Only that read turns the chip
  green ("Text read"); shape, contrast and edge-density signals are shown as
  diagnostics and never count as a detection. "Read from photo — not proof of
  deposit" is always shown; it is not a verdict.
- **Three verdicts** — Eligible / Not eligible / Not yet registered (uncertain),
  with clear explanations including the transition period (Apr–Sep 2026).
- **Nearby return points** — map and list of Return Right machines, sorted by
  distance or postal code. Works offline with cached data.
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
# Deposit-mark negative controls: frames with no mark must never be detected
npm run check:mark-negatives

# Deposit-mark pass timing budget (250 ms/pass)
npm run bench:deposit
```

`npm run check:mark-negatives` generates every frame in code (no image assets,
no network): barcode patch with quiet zones, barcode plus a text line, solid
disc, thin ring, checkerboard, vertical bars, horizontal strokes, random noise,
noisy gradient and flat white/black/grey. It asserts `detected === false` for
all of them and exits non-zero if any one claims a mark. A clearly labelled
*synthetic* positive control (rendered from the in-code glyph table, not a real
photo) asserts the text-verification gate is not simply "always false".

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
  scans are never transmitted.
- RVM issue reports are saved on your device first. Sharing a report with the
  public community board is opt-in (Settings → Share reports, off by default)
  and needs a confirmation tap for each report; shared reports are anonymous
  (machine ID, issue type, optional text up to 200 chars) and expire after
  7 days. Nothing is uploaded silently.
- No accounts, cookies, analytics, or ad SDKs.
- Full details in `docs/PRIVACY.md` and the in-app Settings → Privacy Notice.

## License

MIT
