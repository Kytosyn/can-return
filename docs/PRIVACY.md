# Privacy Notice — Can Return?

_Last updated: 31 December 2026_

## Plain-Language Summary

**Can Return?** is built to do one thing — check if a drink container carries
a 10-cent deposit and help you find a machine to return it. To do this with
maximum privacy, almost everything runs on your device.

The one exception is the optional community **RVM reports** feature: if you
turn on *Share reports* in Settings (off by default) and confirm a send, the
report you wrote — the machine ID, issue type, and any text you typed — is
sent to the app's own server and stored anonymously for up to 7 days. Nothing
is ever uploaded silently.

## What Stays on Your Device (Never Uploaded)

- **Camera images.** When you scan a barcode, the image is processed entirely
  on your device using the BarcodeDetector API. No photo, frame, or visual
  data ever leaves your phone or browser.

- **Your barcodes.** The decoded barcode number is matched against a local
  eligibility database stored in your browser. The barcode is never sent to
  any server.

- **Scan history.** A short list of recent scans is kept locally so you can
  revisit results under **Settings → Recent scans** (last 50 scans, newest
  first, with barcode, verdict, product name and time). This data exists only
  on your device; you can remove a single entry or clear the whole list there,
  or delete everything via Settings → Delete Local Data.

- **Your location.** If you grant location permission, coordinates are used
  solely to sort return points by distance. They are never stored or
  transmitted.

- **Reports you write, by default.** A report is always saved on your device
  first. It leaves the device only through the opt-in step described below.

## What Uses the Network

- **Eligibility database sync.** Once per day (or when you open the app after
  being away), the app downloads a bulk list of registered barcodes over
  HTTPS. This request contains no user data — it is a one-way download of a
  public dataset.

- **Return point data.** When you open the "Nearby" tab, the app fetches a
  list of Return Right machine locations from the API. This request does not
  include your location — the full list is downloaded and sorting happens on
  your device.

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
    this site) in a single public JSON file. That file is readable by anyone
    who requests the API — that is the point of the community board.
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
  part of the public community board), nothing you scan, type, or enter
  leaves your device.

## Your Controls

| Control | How |
|---|---|
| **Share reports (opt-in)** | Settings → Share reports. Off by default. Even when on, each report still needs a tap on *Send anonymously*. |
| **Delete all local data** | Settings → Delete Local Data. Clears scan history, saved reports, cached return points and the Share reports setting (which resets to off). The eligibility database will re-download on next visit. The scan history alone can be cleared (or one entry removed) under Settings → Recent scans. |
| **Camera permission** | Revoke via browser settings or OS settings at any time. Manual barcode entry is always available as an alternative. |
| **Location permission** | Revoke via browser settings or OS settings at any time. Postal code search works without location access. |
| **Offline use** | After the first sync, the app works fully offline. You can turn off mobile data and still check barcodes against the cached database. |

## Data Storage Details

All persistent data is stored in your browser's IndexedDB under the `bcrs:`
key prefix:

| Key | Contents | Retention |
|---|---|---|
| `bcrs:eligibility-db` | The full eligibility database (barcode → material/size/status) | Replaced on each sync (~daily) |
| `bcrs:scan-history` | Last 50 scans (barcode, verdict, product name, timestamp), shown in Settings → Recent scans | Until you remove an entry, clear the list in Settings → Recent scans, or delete local data |
| `bcrs:return-points` | Cached return point list with coordinates and hours | Replaced on each fetch |
| `bcrs:rvm-reports` | Community RVM reports downloaded from the API plus reports you submitted locally (machine ID, issue, optional text, timestamp) | Remote reports expire after 7 days; local copies until you delete local data |
| `bcrs:report-upload-opt-in` | Whether *Share reports* is on (`true`) or off (`false`/unset) | Until you change it or delete local data |

## Capacitor (Native App) Version

When used as a native Android/iOS app via Capacitor, the same privacy
principals apply. The app runs in a webview with the same on-device
architecture. No additional native permissions are requested beyond camera
(for barcode scanning) and location (for return point sorting), both of which
are optional and explained at the point of request. Report sharing is
designed for the hosted web app; the native build does not upload reports.

## Changes to This Notice

If this notice is updated, the "Last updated" date at the top will change.
Material changes will be highlighted in the app.

## Contact

This is an independent, open-source tool. It is not affiliated with NEA
Singapore, the BCRS operator, or Return Right. For questions about the app's
privacy practises, open an issue on the project repository.
