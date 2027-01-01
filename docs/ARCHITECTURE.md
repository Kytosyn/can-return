# Architecture — Can Return?

## Overview

**Can Return?** is an offline-first, privacy-by-design application that lets
Singapore consumers check whether a beverage container carries a 10-cent
deposit under the BCRS (Beverage Container Return Scheme), and find the
nearest Return Right reverse vending machine to redeem it.

The product serves two user groups: regular users who install a native app,
and privacy-focused users who want a no-signup, no-install web experience
with identical core functionality. All three surfaces — PWA, Android, and
iOS — are built from a single React codebase, with Capacitor providing
native wrappers for the app stores. In this repository the PWA is the shipped
surface (https://can-return.vercel.app); `capacitor.config.ts` and `npm run
cap:sync` are wired, while the generated `android/` and `ios/` projects are
gitignored and no native build is published.

## Tech Stack

| Layer | Choice | Rationale |
|---|---|---|
| **UI framework** | React 18 + TypeScript | Mature ecosystem, huge component library pool, excellent PWA support via Vite. |
| **Build tool** | Vite | Sub-second HMR, native ESM dev server, optimised production builds with code splitting. PWA plugin for service worker generation. |
| **Styling** | Tailwind CSS | Utility-first, zero-runtime CSS. Small production bundle via purging. Works identically in PWA and Capacitor webview. |
| **State** | Zustand | 1.1 KB, no boilerplate, hooks-based. Works outside React for service-worker or Capacitor bridge scenarios. |
| **Persistence** | idb-keyval (IndexedDB) | Simple key-value wrapper over IndexedDB. Works in all modern browsers and Capacitor webviews. No server dependency. |
| **Barcode scanning** | BarcodeDetector API + barcode-detector polyfill (zxing-wasm) | Native API where available (Chrome 83+), WASM polyfill elsewhere. Fully client-side — images never leave the device. |
| **Image classification** | TensorFlow.js + MobileNet v2 (experimental) | On-device container guess from real pretrained MobileNet v2 weights trained on ImageNet-1k (`@tensorflow-models/mobilenet`, Apache-2.0). ImageNet class labels are mapped to packaging categories via a small documented heuristic map; the result is labelled experimental and **never** changes an eligibility verdict. No random/placeholder reference embeddings are shipped. ~14 MB model, downloaded once from `storage.googleapis.com` and cached by the service worker, code-split from main bundle. |
| **Maps** | Leaflet (direct, no react-leaflet) + CARTO `dark_all` raster tiles | Keyless: no API key, no account, no env vars, no Mapbox GL JS. Drag-zoom raster map with status-coloured divIcon markers and popups. Leaflet's marker images are imported through Vite so they ship as local hashed assets — only the map tiles themselves are fetched at runtime, from `https://{s}.basemaps.cartocdn.com` (see Privacy). |
| **Mobile wrapper** | Capacitor 6 | Wraps the same PWA build in a native shell (`capacitor.config.ts`, `@capacitor/geolocation`, `@capacitor/app`). Single codebase for Android + iOS; the `android/` and `ios/` projects are gitignored and no native build is published — the PWA is the shipped surface. |
| **PWA** | vite-plugin-pwa (Workbox) | Automatic service worker generation, offline caching, install prompt support. |

### Why Capacitor over React Native or Flutter?

- **Maximum code reuse:** The PWA *is* the app. Capacitor wraps it — no separate
  mobile codebase to maintain. React Native would require rewriting the UI layer
  and barcode-scanning integration. Flutter would mean a full rewrite in Dart.
- **Barcode scanning:** The BarcodeDetector Web API (with WASM polyfill) works
  identically in browsers and Capacitor webviews. No native camera bridge needed.
- **Bundle size:** measured from a clean-checkout `npm run build` +
  `npm run check:bundle` (real file sizes, 2 Jan 2027): first paint is the entry
  chunk 376.11 KiB raw / 117.80 KiB gzip plus 42.17 KiB of CSS; the only
  `modulepreload` in `index.html` is Rollup's 0.67 KiB CommonJS helper. The
  heavy chunks are lazy: scanner 43.22 kB, Nearby page (with Leaflet) 174.73 kB,
  classifier (TF.js + MobileNet) 1,907.98 KiB — the classifier is fetched only
  when the camera starts or the identify tab opens, and is deliberately not in
  the service-worker precache (~2.1 MiB total). React Native or Flutter apps
  start at 10+ MB; for the privacy-focused no-install web version, fast load on
  mobile data is critical. Budgets are enforced by `npm run check:bundle` in CI
  and an LCP budget of 2,500 ms in `e2e/polish.spec.ts` (measured 216–552 ms);
  see [`docs/ACCESSIBILITY.md`](ACCESSIBILITY.md).
- **App store presence:** Capacitor produces real Android/iOS binaries for users
  who want home-screen presence and camera shortcuts.

## Architecture Diagram

```
┌──────────────────────────────────────────────────────────┐
│                     Client Surfaces                       │
│                                                          │
│  ┌─────────────┐  ┌──────────────┐  ┌──────────────┐    │
│  │  PWA (Web)   │  │  Android     │  │  iOS         │    │
│  │  (primary)   │  │  (Capacitor) │  │  (Capacitor) │    │
│  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘    │
│         │                 │                 │             │
│         └────────┬────────┴────────┬────────┘             │
│                  │                 │                       │
│          ┌───────▼─────────────────▼───────┐              │
│          │     Shared React Codebase       │              │
│          │  ┌──────────────────────────┐   │              │
│          │  │  Barcode Scanner Module  │   │              │
│          │  │  (BarcodeDetector API /  │   │              │
│          │  │   zxing-wasm polyfill)   │   │              │
│          │  └──────────────────────────┘   │              │
│          │  ┌──────────────────────────┐   │              │
│          │  │  Eligibility Engine      │   │              │
│          │  │  (client-side matching)  │   │              │
│          │  └──────────────────────────┘   │              │
│          │  ┌──────────────────────────┐   │              │
│          │  │  Return Point Snapshot   │   │              │
│          │  │  (bundled, no live API)  │   │              │
│          │  └──────────────────────────┘   │              │
│          │  ┌──────────────────────────┐   │              │
│          │  │  Local Storage (IDB)     │   │              │
│          │  │  - Registry              │   │              │
│          │  │  - Scan history          │   │              │
│          │  │  - Reports + opt-in flag │   │              │
│          │  └──────────────────────────┘   │              │
│          └─────────────────────────────────┘              │
└──────────────────────────────────────────────────────────┘
                         │
        HTTPS (same origin: can-return.vercel.app)
                         │
        ┌────────────────┴──────────────────┐
        │  /bcrs-products.json (static —   │
        │  curated starter registry,        │
        │  re-read after 24 h)              │
        │  /api/reports (Vercel function —  │
        │  GET community reports, opt-in    │
        │  POST; private Vercel Blob)       │
        └───────────────────────────────────┘

Third-party requests (network only, no user content):
  storage.googleapis.com  — MobileNet v2 model files, once, when the camera
                            starts or the Identify tab opens (cached by the
                            service worker)
  {s}.basemaps.cartocdn.com — CARTO raster map tiles for the Nearby map
```

## Data Flow

### Packaging Identification (Image Classifier)

A secondary, optional, **experimental** flow lets users photograph a container
to get a rough packaging-type guess. Eligibility is never derived from it.

**How it works:**

1. User opens the "Identify (experimental)" tab and either captures a photo or
   uploads one.
2. TensorFlow.js loads MobileNet v2 (~14 MB, downloaded from Google's public
   `tfjs-models` bucket at `storage.googleapis.com` and cached by the service
   worker after the first load) with its pretrained ImageNet-1k weights
   (`@tensorflow-models/mobilenet`, Apache-2.0).
3. `mobilenet.classify(image, 10)` returns the real top-10 ImageNet labels and
   softmax probabilities. A documented heuristic map
   (`IMAGENET_CLASS_TO_CATEGORY` in `src/lib/classifier/packaging-classifier.ts`)
   maps exactly six labels — `beer bottle`, `wine bottle`,
   `pop bottle, soda bottle`, `water bottle`, `milk can` and `carton` — to the
   categories `bottle/glass`, `bottle/plastic`, `can/steel` and
   `packet/tetrapak`. `mapPredictions()` (pure, unit-tested with no model or
   DOM) accepts the guess only when the model's **top-1** label is a mapped
   class and its probability is at least 15%
   (`CONFIDENT_MATCH_PROBABILITY`, an uncalibrated bar). A mapped label lower
   in the top-10 is never a match; the top 3 mapped labels and the raw top-10
   are still reported for transparency.
   ImageNet-1k has no drinks-can class, so a drinks can cannot be identified;
   `milk can` is the only can class and maps to `can/steel`. There is no
   `can/aluminium` category (it was unreachable and has been removed).
   `npm run check:classifier-map` fails if any `PackagingCategory` has no
   source ImageNet class or if a class contradicts its category's material.
4. Every result is marked **experimental** (`experimental: true`) and carries
   no BCRS eligibility field. The UI shows the ImageNet label probability and
   the caveat "Experimental — not a BCRS verdict". Probabilities are
   pretrained ImageNet class probabilities, not calibrated container
   probabilities.

**What is not shipped yet:** labelled BCRS reference embeddings. Earlier builds
filled reference vectors with `Math.random()`, which produced meaningless
similarity scores; that path has been removed. `computeEmbedding()` remains for
a future reference-embedding dataset, which must ship as a JSON asset with a
documented, licensed image source before real similarity matching is enabled.

**Privacy:** The model and all inference run entirely on-device. The image
never leaves the browser. The MobileNet model weights are fetched once from
Google's public `tfjs-models` bucket (`storage.googleapis.com`) when the camera
starts (live scanner) or the Identify tab opens — a third-party request to
Google that carries the user's IP address, made without opt-in — and are
cached by the service worker
(`CacheFirst`, cache `mobilenet-model`), so later visits do not re-fetch them.
This request is disclosed in `docs/PRIVACY.md` and in the in-app privacy
notice.

**Limitations:** This is an experimental ImageNet-landmark guess, not a
material classifier and not a product identifier. Only the top-1 label at
>= 15% counts, and a drinks can cannot be identified from an ImageNet label. It
cannot mark a container eligible or ineligible. For a definitive answer, scan
the barcode.

### SG Return Deposit Mark (artwork template match — measured)

`detectDepositMark()` (`src/lib/deposit-mark/`) downscales the frame to 256 px
on its longest side and matches it against the SG Return 10c mark's own
artwork: the official mark's ink-coverage bitmap (embedded in
`src/lib/deposit-mark/mark-template.ts`, generated by
`scripts/gen-mark-template.mjs` from
`fixtures/deposit-mark/source/sg-return-mark.png`) at multiple heights
(28–210 px, geometric steps) and rotations (5 coarse angles, refined to 1.5°).
A coarse smoothed normalised cross-correlation (NCC) proposes placements, hill
climbing refines them, and the best placements are scored two ways:

- `artworkMatch` — NCC over the whole mark mask (the arrow ring + lettering),
- `letteringMatch` — NCC over the inner "10c / SG / RETURN" lettering core.

`confidence = (artworkMatch + letteringMatch) / 2`, and `detected` is
`confidence >= CONFIDENCE_THRESHOLD` (0.60). Requiring the lettering core is
what rejects generic three-arrow recycle logos, roundels and coins that the
old shape/contrast heuristic flagged.

**Measured accuracy** (1 Jan 2027, `npm run measure:deposit`) on two labelled
sets:

| set | frames | threshold | TP | FP | FN | TN | precision | recall | FPR |
|---|---|---|---|---|---|---|---|---|---|
| calibration `fixtures/deposit-mark/` | 56 pos + 52 neg | 0.60 | 56 | 0 | 0 | 52 | 1.000 | 1.000 | 0.000 |
| held-out `fixtures/deposit-mark-heldout/` | 30 pos + 30 neg | 0.60 | 28 | 1 | 2 | 29 | 0.966 | 0.933 | 0.033 |

The held-out set comes from a separate generator with realistic variation
(perspective/keystone, cylindrical label curvature, anisotropic stretch,
lighting gradients/vignette/glare, motion and defocus blur, grain, JPEG-style
block quantisation, colour cast, dark and silver labels) and a fresh negative
suite (generic recycle rings, "10c RETURN" stamps, bottle caps, coffee rings,
10-cent text labels, promo badges, price roundels, QR/barcodes, receipts,
shelves, coins, UI/document pages). Every positive composites the same official
artwork, so this is a generalisation check on the artwork match, not a
field-photo evaluation.

- **CI gate**: `src/lib/deposit-mark/analyze.test.ts` and
  `npm run check:deposit` fail if either set misses precision >= 0.90,
  recall >= 0.80 or FPR <= 0.10. The previous test that locked in the old
  heuristic's numbers (precision 0.533, 49/52 negatives flagged) is superseded.
- **Performance**: one pass at 256 px stays well under the 250 ms budget
  (`npm run bench:deposit`: 20–70 ms on the synthetic worst cases); the search
  has a 220 ms wall-clock cap (`ANALYSIS_BUDGET_MS`) that stops early on slow
  devices and errs toward "not detected". The labelled-fixture measurement runs
  with that cap disabled (`budgetMs: Infinity`) so host speed cannot change a
  measured result.
- **Still not proof of deposit**: `detected` never changes an eligibility
  verdict. Eligibility comes from the barcode alone (`src/lib/eligibility/`);
  the visual match is a separate hint shown in the result card and live chip,
  and the UI states the measured numbers and the barcode caveat.
- **Limitations**: fixtures are synthetic (composited artwork, procedurally
  varied backgrounds and warps), not field photos; marks are expected
  dark-on-light (reversed-polarity print and heavy perspective beyond ~15% are
  not modelled). Full dataset, provenance, sweep tables and method in
  `docs/DEPOSIT-MARK-ACCURACY.md`.

### Barcode Scan → Eligibility Check

1. User taps "Start Scanning" → camera stream opens via `getUserMedia`.
2. `BarcodeDetector` (native or polyfill) runs on each video frame.
3. First detected barcode is returned as a string (EAN-13/UPC-A).
4. The barcode is normalised to a canonical 14-digit GTIN and matched against
   the on-device product registry (IndexedDB).
5. A verdict is returned: **Eligible** / **Not eligible** / **Uncertain**.
6. The scan is recorded to local history (never leaves the device).

### Product Registry: curated starter list + user-loaded registry

Barcode confirmation needs a registry of BCRS-eligible products. **No official
bulk BCRS registry is public** (NEA tells consumers to look for the Deposit Mark
on the container), and we do not invent barcodes, so:

- **Bundled starter list** — `public/bcrs-products.json` ships `version: 3`
  with 46 single-container plastic bottles, each checked against its NTUC
  FairPrice product page on 2027-01-01: `barcode` (EAN-13), `productName`,
  `producer`, `volumeMl`, `material` (`pet` where the page names PET, otherwise
  `other_plastic` where the page says `Plastic Bottle`), `hasDepositMark: true`
  (the page marks the item `isBCRS: true` with a `+$0.10` deposit, and the SG
  Return Deposit Mark has been mandatory since 1 Oct 2026), plus `sourceUrl` and
  `checkedAt`. `docs/STARTER-REGISTRY.md` lists every row and why cans, single
  water bottles whose page does not name the material, and multipacks were left
  out. On a fresh install `syncEligibilityRegistry()` fetches the file and
  barcode lookups confirm against it with no manual import.
- **Off-list barcodes stay `uncertain`** — a valid GTIN that is not in the list
  returns `uncertain / not_in_registry` and points at the Deposit Mark; it is
  never `not_eligible`. `not_eligible` is reserved for confirmed exclusions
  (uncovered material or out-of-range size) on a listed row.
- **Network sync** (`syncEligibilityRegistry()` in `src/lib/eligibility/sync.ts`)
  prefers a fresh IndexedDB cache (< 24 h), then `/bcrs-products.json`, then the
  stale cache, then the empty offline seed (`getSeedDatabase()`, which answers
  `uncertain / no_registry` and points the user at the SG Return Deposit Mark).
  An empty document from the network is treated as the seed and **never
  replaces a registry already on the device** — otherwise a loaded registry
  would silently switch off again on the next daily sync. A server registry
  with a lower `version` than the device's is never applied.
- **User-loaded registry** (Settings → *Load product registry*) — a file
  `<input type="file" accept=".json">`; `parseRegistryFile()` in
  `src/lib/eligibility/import.ts` parses the JSON and applies the same rules as
  the network sync (`inspectRegistry()` / `validateRegistry()`). On success
  `installImportedRegistry()` saves it with `saveEligibilityDb()` and it
  becomes the active registry immediately, so scans answer against it. On
  failure **nothing changes** — the file is not saved and the previous registry
  stays active.

Refusal rules for an imported file, surfaced in Settings as the reason:

| Refusal code | When |
|---|---|
| `empty_file` | the file is empty |
| `invalid_json` | `JSON.parse` fails |
| `not_a_registry` | not an object, no whole-number `version`, or `entries` is not a list |
| `version_too_old` | `version` < 2 (the old sample database, invented barcodes) |
| `no_products` | `entries: []` — the empty seed / a file with no products |
| `no_valid_rows` | rows exist but none has a valid GTIN, material, volume and boolean `hasDepositMark` |
| `duplicate_gtins` | the same GTIN (any printed form) appears on more than one row — refused rather than guessing which row is right |
| `persist_failed` | IndexedDB rejected the write (store action), so the previous registry stays active |

Rows that are individually invalid are skipped with a count when other rows are
valid (`invalidRows` in the success message). `sourceUrl` (must be http/https)
and `checkedAt` (must be a real `YYYY-MM-DD` date) are kept when valid and
dropped from the row otherwise. Registry version, `source`, `lastSynced` (the
file's value, or the import time) and the entry count are shown in Settings;
`RegistryStatus.origin` is `"import"` for a loaded file.

`npm run check:registry` (`scripts/check-registry-import.mjs` +
`scripts/check-registry-import.ts`) exercises this path offline against a
3-entry fixture with synthetic test-only GTINs: PET 500 ml and aluminium 330 ml
→ `eligible`, glass 500 ml → `not_eligible / excluded_material`, EAN-13 / UPC-A /
GTIN-14 forms of the same GTIN all resolve, every refusal above leaves the
installed registry untouched, and a sync that fetches the empty seed keeps a
loaded registry (origin `cache`, verdicts unchanged). The shipped starter list
is validated separately by `src/lib/eligibility/shipped-registry.test.ts`.

### Return Point Lookup

Return-point data is **snapshot-only**: the app makes no live request to any
upstream machine API.

1. User taps "Use my location" → just-in-time permission prompt with
   plain-language explanation.
2. If granted, coordinates are used on-device to sort the bundled snapshot's
   points by distance and to centre the map on the user's position at zoom 14.
3. If denied, user can enter a 6-digit Singapore postal code instead.
4. `loadReturnPoints()` reads the same-origin bundled snapshot
   `public/rvm-locations.json`; `parseSnapshot()` validates `scrapedAt`,
   `locations[]` and `count`. `lastSynced` and `dataAsOf` are the file's
   `scrapedAt` — never "now". The list header shows that capture date and its
   age ("Data from 31 Aug 2026 · N days old") and an amber banner says the
   list is a bundled snapshot whose machine statuses may have changed.
5. Each machine status maps through `statusKey()`: RUNNING / FULL / ERROR /
   OFFLINE / MAINTENANCE / UNKNOWN have their own badge; UNKNOWN (and any
   unrecognised value) renders "Unknown", never the green "Online" badge.
6. If the snapshot itself cannot be read (non-ok response, network error, or a
   payload without a valid `scrapedAt` / non-empty `locations[]` / matching
   `count`), the result is `{ points: [], source: "none", stale: true,
   lastSynced: null, dataAsOf: null }`: the list is empty and the page shows
   `nearby.loadFailed` with a "Try again" button (`nearby.retry`) rather than
   placeholder machines.

### Return-point snapshot

`public/rvm-locations.json` ships with the build and is the only return-point
data source:

```json
{
  "scrapedAt": "2026-08-31T17:57:33Z",
  "count": 1287,
  "locations": [
    {
      "id": 2406,
      "name": "FairPrice Bukit Panjang Plaza",
      "address": "No.1 Jelebu Rd, …, 677743",
      "postalCode": "677743",
      "lat": 1.38133,
      "lng": 103.7643,
      "status": "RUNNING",
      "hours": "Mon - Sun:  08:00 AM - 11:00 PM",
      "supplier": "SGRECYCLE001",
      "color": "Red"
    }
  ]
}
```

- The bundled snapshot was captured 2026-08-31T17:57:33Z: 1287 machines —
  RUNNING 1136, FULL 108, OFFLINE 21, ERROR 18, MAINTENANCE 2, UNKNOWN 2.
- **Why snapshot-only:** the upstream BCRS BTS endpoint
  (`https://bts.bcrs.sg/api/v1/locations`, the unofficial endpoint behind
  returnright.sg) answered HTTP 403 (Azure Application Gateway) on every path
  from both egress points available on 2026-12-31 (CT100 and the Hermes
  web-extract egress). The app therefore makes no live request and the service
  worker has no runtime route for that host. See decision 2 in
  `docs/ROADMAP.md`. Revisit only if a working source is verified from a
  Singapore network.
- **Refresh procedure** (`scripts/refresh-rvm-snapshot.mjs`, wired as
  `npm run refresh:rvm`):
  1. Try the upstream directly: `node scripts/refresh-rvm-snapshot.mjs`. From
     CT100 this exits 1 with `upstream returned HTTP 403`, which is expected
     until a reachable source exists.
  2. Otherwise capture the machine list from a Singapore network (a browser or
     device on a Singapore connection — e.g. save the BTS API response JSON)
     and import it:
     `node scripts/refresh-rvm-snapshot.mjs --file ~/bts-locations.json`.
     `--scraped-at <ISO>` sets the capture time (default: the file's own
     `scrapedAt`, else now); `--out <path>` sets the output file; `--dry-run`
     validates and prints the summary without writing.
  3. The script accepts `{data:[…]}` (API response), `{scrapedAt,count,locations}`
     (an existing snapshot) or a plain array; normalises each machine to the
     snapshot schema; rejects missing/invalid id, name, lat, lng or status,
     duplicate ids and fewer than 1000 locations (`--min`); writes minified
     JSON with `scrapedAt`, `count` and `locations`; and prints the status
     histogram.
  4. Commit the refreshed file, then run `npm run build`, `npm test` and
     `npm run check:live`. The live check asserts `scrapedAt` is a valid ISO
     timestamp and `count === locations.length`.
7. The map is drawn with Leaflet raster tiles from
   `https://{s}.basemaps.cartocdn.com` (CARTO, © OpenStreetMap contributors).
   Tile requests carry the request IP and the tile coordinates of the
   displayed viewport; when the map is centred on the user's coordinates
   (step 2) those tile coordinates reflect the user's neighbourhood (see
   Privacy). Tiles are not cached for offline use.

## Data Models

### Eligibility Database

```typescript
interface DepositMarkEntry {
  barcode: string;        // EAN-13 or UPC-A
  material: "pet" | "pp" | "hdpe" | "ldpe" | "other_plastic" | "aluminium" | "steel" | "glass" | "carton" | "pouch" | "other";
  // plastics and metals are covered; glass, carton, pouch and other are excluded
  volumeMl: number;       // 150–3000 for BCRS range
  hasDepositMark: boolean;
  productName?: string;
  producer?: string;
  sourceUrl?: string;     // public page the row was checked against (http/https)
  checkedAt?: string;     // date that page was checked (YYYY-MM-DD)
}

interface EligibilityDatabase {
  version: number;        // >= 2 (version 1 = retired sample data; 3 = starter list)
  lastSynced: string | null;  // ISO 8601, null for the bundled offline seed
  source: string;         // provenance, shown in Settings
  notes?: string;
  entries: DepositMarkEntry[];
}
```

### Return Point

```typescript
interface ReturnPoint {
  id: string;
  name: string;
  address: string;
  postalCode: string;
  latitude: number;
  longitude: number;
  operatingHours: string;
  type: "rvm" | "collection_point";
  isOperational: boolean;
  capacityPercent: number | null;  // 0–100, null if unknown
  status?: string;  // snapshot status: RUNNING, FULL, ERROR, OFFLINE, MAINTENANCE, UNKNOWN
}
```

### Scan Record (local only)

```typescript
interface ScanRecord {
  barcode: string;
  verdict: string;
  productName?: string;
  scannedAt: string;  // ISO 8601
}
```

## Offline-First, Client-Side Design

**Why this approach:**

1. **Privacy:** Barcodes and camera images never leave the device for
   eligibility checks. Network requests are: the same-origin static
   `/bcrs-products.json` registry refresh (no user data) and the same-origin
   `/api/reports` GET; the MobileNet model files from
   `storage.googleapis.com` when the camera starts or Identify opens (third-party request to
   Google, carrying the request IP, cached by the service worker after the
   first download); and CARTO raster map tiles for the Nearby map
   (third-party request to `basemaps.cartocdn.com`, carrying the request IP and
   the displayed tile coordinates — which reflect the user's area when the map
   is centred on their location). Both third-party requests are disclosed in
   `docs/PRIVACY.md` and the in-app privacy notice.

2. **Speed:** Client-side matching is instant. No network round-trip per
   scan means the result appears in <50 ms, even on slow mobile connections.

3. **Reliability:** Barcode checks work fully offline once the registry has loaded
   (the starter registry is cached on-device). The container classifier
   works offline after its model has been downloaded once (service-worker
   cached). The Nearby list is read from the bundled snapshot in the app and
   works offline, but the map
   needs a network connection because CARTO tiles are fetched live. Singapore
   MRT tunnels therefore don't break barcode checks or the list, but do blank
   the map tiles.

4. **Low friction:** No account, no login, no cookies. Privacy-focused
   users can open the PWA URL, scan a barcode, and close the tab with zero
   persistent footprint.

5. **Transition period awareness:** The eligibility engine explicitly handles
   the Apr–Sep 2026 transition window, returning "uncertain" instead of a
   false negative for products that haven't been registered yet.
