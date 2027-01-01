# Privacy Notice — Can Return?

_Last updated: 2 January 2027 (SGT)_

## Plain-Language Summary

**Can Return?** is built to do one thing — check if a drink container carries
a 10-cent deposit and help you find a machine to return it. To do this with
maximum privacy, almost everything runs on your device.

The exceptions are listed below: the optional community **RVM reports**
feature (off by default), and two third-party requests needed for optional
features — Google's model files for the experimental container classifier,
downloaded when the camera starts or Identify opens, and CARTO map tiles for the "Nearby"
map. For the opt-in reports, if you turn on *Share reports* in Settings (off
by default) and confirm a send, the report you wrote — the machine ID, issue
type, and any text you typed — is sent to the app's own server and stored
anonymously for up to 7 days. Nothing is ever uploaded silently.

## What Stays on Your Device

- **Camera images.** When you scan a barcode, the image is decoded entirely
  on your device — with the browser's built-in BarcodeDetector where it
  exists, otherwise with a bundled WebAssembly decoder (zxing-wasm, served
  from this site as `/zxing_reader.wasm`, no third-party CDN). No photo,
  frame, or visual data ever leaves your phone or browser.

- **Your barcodes.** The decoded barcode number is matched against a local
  eligibility database stored in your browser. The barcode is never sent to
  any server.

- **Scan history.** A short list of recent scans (last 50: barcode, verdict,
  product name, timestamp) is stored locally so results can be revisited. The
  list is written on this device only; a history screen is not shown in the
  app yet (card `t_659dee63`). It can be deleted at any time via Settings →
  Delete Local Data.

- **Your location.** If you grant location permission, your coordinates stay
  on your device and are used to sort return points by distance and to centre
  the "Nearby" map on your position. They are never stored by us or sent to
  our API — but the map is drawn with CARTO map tiles, so when the map is
  centred on you the tile requests for that area (which reveal roughly where
  you are) are sent to CARTO with your IP address. See "What Uses the
  Network" below. If you decline location and use postal-code search instead,
  the map is not centred on your coordinates.

- **Reports you write, by default.** A report is always saved on your device
  first. It leaves the device only through the opt-in step described below.

## What Uses the Network

- **Container classifier model (Google).** When you start the camera in the
  live scanner or open the Identify (experimental) tab, the on-device
  MobileNet v2 classifier downloads its model files (~14 MB) from Google's
  public `tfjs-models` bucket at `storage.googleapis.com`. It is not requested
  on page load or on a barcode-only scan. This is a third-party request to
  Google that carries your IP address, and it happens without any opt-in. The model is cached by the service worker after the
  first download, so later visits do not re-fetch it. Only the model is
  downloaded: the photo you classify is processed on your device and never
  sent.

- **Map tiles (CARTO, using OpenStreetMap data).** When the "Nearby" tab shows
  the map, Leaflet requests raster map tiles from
  `basemaps.cartocdn.com` (CARTO). Each tile request carries your IP address
  and the tile coordinates of the map area being displayed. If you granted
  location permission, the map is centred on your coordinates at zoom 14, so
  the requested tile coordinates reflect the area you are in — that is
  location information leaving your device to CARTO. The map attribution
  credits OpenStreetMap and CARTO. Tiles are not cached for offline use.

- **Eligibility registry refresh (same site).** The product registry is a
  static file served from this app's own domain, `/bcrs-products.json` (the
  curated starter list, see `docs/STARTER-REGISTRY.md`). It is re-read over
  HTTPS after 24 hours and cached on the device; there is no external
  dataset API. The request contains no user data — no barcode you scanned is
  ever sent with it.

- **Return point data (bundled — no network request).** Return Right machine
  locations ship with the app as a bundled snapshot (`/rvm-locations.json`,
  captured 31 Aug 2026). Opening the "Nearby" tab does not request machine
  locations from any server — the list is read from the app itself and
  sorting by distance happens on your device. The Nearby list shows the
  snapshot's capture date and how many days old it is, because machine
  statuses may have changed since it was captured.

- **Community reports (download only).** When you open the "Nearby" tab, the
  app downloads the anonymous user reports submitted in the last 7 days
  (`GET /api/reports`) so issue alerts can be shown on the map. This request
  carries no user data. Reports contain no account, name, or device ID.

- **Sharing a report (opt-in, off by default).** If — and only if — you turn
  on *Settings → Share reports* and then tap *Send anonymously* on a report
  you just submitted, the app sends that report to its own server:

  - **What is sent:** the return machine ID (from the public Return Right
    machine list), the issue type you picked (e.g. "Machine Full"), and the
    optional details text you typed, capped at 200 characters. The server
    attaches a random report ID and the server time it received. No account,
    name, email, device ID, precise location, or IP address is stored with
    the report.
  - **Where it goes:** `POST https://can-return.vercel.app/api/reports`,
    which stores it in Vercel Blob storage (the same hosting as the rest of
    this site) in a single **private** JSON file, readable only by the API
    (not by blob URL). The API's `GET /api/reports` list is public — that is
    the point of the community board.
  - **Retention:** reports older than 7 days are deleted when the API is
    next read, and the list is capped at 2,000 reports. Your local copy
    stays on your device until you delete local data.
  - **How to stop:** turn off *Share reports* in Settings at any time; no
    further reports will be sent. Settings → Delete Local Data also clears
    saved reports and resets the setting to off. Reports already shared
    cannot be individually recalled, but expire within 7 days.

  The server also applies a simple per-IP rate limit (in memory, not stored)
  and only accepts report submissions from the app's own origin.

## What We Never Do

- **No account or login.** You never need to sign up, log in, or identify
  yourself.

- **No cookies or tracking.** We do not use cookies, fingerprinting, local
  storage identifiers, or any cross-site tracking technology.

- **No third-party analytics or ads.** No Google Analytics, Facebook Pixel,
  advertising SDKs, or data broker integrations. If we ever add
  privacy-preserving analytics (e.g. Plausible or a self-hosted counter), it
  will be aggregate-only, cookieless, and disclosed here first.

- **No data sales or sharing.** We do not sell, share, or monetise any user
  data. Apart from a report you explicitly choose to share (and which becomes
  part of the public community board) and the model download / map-tile
  requests described above, nothing you scan, type, or enter leaves your
  device. The model download goes to Google and the map tiles to CARTO; those
  requests carry your IP address (and tile coordinates reflecting the map
  view, which is centred on you when location is granted).

## Your Controls

| Control | How |
|---|---|
| **Share reports (opt-in)** | Settings → Share reports. Off by default. Even when on, each report still needs a tap on *Send anonymously*. |
| **Delete all local data** | Settings → Delete Local Data. Clears scan history, saved reports and the Share reports setting (which resets to off). The bundled starter registry reloads on your next visit. Return-point data is a bundled snapshot and is not stored locally. |
| **Camera permission** | Revoke via browser settings or OS settings at any time. Manual barcode entry is always available as an alternative. |
| **Location permission** | Revoke via browser settings or OS settings at any time. Postal code search works without location access. |
| **Offline use** | Barcode checks work offline after the registry has loaded once (the starter registry is cached on your device). The container classifier works offline after its model has been downloaded once (cached by the service worker). The Nearby list is read from the bundled snapshot in the app, so it works offline; the map needs a network connection because the CARTO tiles are fetched live. |

## Data Storage Details

All persistent data is stored in your browser's IndexedDB under the `bcrs:`
key prefix:

| Key | Contents | Retention |
|---|---|---|
| `bcrs:eligibility-db` | The product registry loaded on this device (barcode → material/size/status) | Reloaded from the same-site starter list `/bcrs-products.json` after 24 h, or replaced by a file you import in Settings |
| `bcrs:scan-history` | Last 50 scans (barcode, verdict, product name, timestamp) | Until you delete it |
| `bcrs:rvm-reports` | Community RVM reports downloaded from the API plus reports you submitted locally (machine ID, issue, optional text, timestamp) | Remote reports expire after 7 days; local copies until you delete local data |
| `bcrs:report-upload-opt-in` | Whether *Share reports* is on (`true`) or off (`false`/unset) | Until you change it or delete local data |

## Capacitor (Native App) Version

When used as a native Android/iOS app via Capacitor, the same privacy
principals apply. The app runs in a webview with the same on-device
architecture. No additional native permissions are requested beyond camera
(for barcode scanning) and location (for return point sorting and map centring), both of which
are optional and explained at the point of request. Report sharing is
designed for the hosted web app; the native build does not upload reports.

## Changes to This Notice

If this notice is updated, the "Last updated" date at the top will change.
Material changes will be highlighted in the app.

## Contact

This is an independent, open-source tool. It is not affiliated with NEA
Singapore, the BCRS operator, or Return Right. For questions about the app's
privacy practises, open an issue on the project repository.
