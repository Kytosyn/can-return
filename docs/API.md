# API — `/api/reports`

The app's only write endpoint. It is a Vercel serverless function
(`api/reports.ts`) backed by one JSON file in Vercel Blob
(`rvm-reports.json`, **private** access, `application/json`). There is no
database.

The Blob store itself is private: the API writes with `access: "private"`
and reads with the authenticated `@vercel/blob` `get()` call
(`access: "private"`, `useCache: false`). The blob URL is never publicly
readable; the stored file is exposed to the app only through
`GET /api/reports`.

## What it stores

Each report is anonymous and contains only:

| Field | Notes |
|---|---|
| `id` | UUID generated server-side |
| `rvmId` | Return machine id, trimmed, max 64 chars |
| `issue` | one of `full`, `broken`, `offline`, `damaged`, `slow`, `other` |
| `description` | optional, trimmed, max 200 chars |
| `createdAt` | ISO 8601, generated server-side |

No user ids, IP addresses, cookies or client-supplied identifiers are stored.
`id` and `createdAt` sent by a client are ignored.

## Endpoints

- `GET /api/reports` → `200` JSON array of reports (newest first), pruned to
  the last 7 days. `Cache-Control: no-store`; no wildcard CORS header.
- `POST /api/reports` → `201` with the created report, unchanged response
  shape, **only when the write was verified** (see concurrency below).
  `503` with `Retry-After: 2` and `{ "error": ... }` when the write could not
  be confirmed (attempt budget or deadline exhausted) — the client keeps its
  local copy and can retry. Same-origin only (`Origin` must match the
  deployment, else `403`); `rvmId` and `issue` are required (`400` otherwise).
- `OPTIONS` → `204` with `Allow: GET, POST, OPTIONS`; any other method → `405`.

## retention and limits

- **7-day prune** — reports older than 7 days (`MAX_AGE_MS`) are dropped on
  read and before every write.
- **2000-report cap** — `MAX_REPORTS = 2000`; when a write exceeds it the
  oldest rows are truncated.
- **Rate limit** — 5 POSTs per 10 minutes per IP (`RATE_LIMIT_MAX`, window
  10 min), returning `429` with `Retry-After`. The counter lives in module
  scope, so it is **per warm serverless instance**, not global: a cold start
  resets it and concurrent instances each get their own budget. It blunts
  casual spam; it is not a hard quota. The IP key is `x-forwarded-for`,
  which Vercel sets and overwrites at the edge.

## Concurrency — decided design (Option A: one file, 12 attempts, 503 on unverified)

All reports live in **one** Blob file (`rvm-reports.json`), so a POST is a
read-modify-write with no cross-request transaction. `appendReport()` in
`api/reports.ts` handles that as follows:

1. **Conditional write.** `head()` returns the blob's ETag on Vercel Blob and
   `put()` is sent with `ifMatch`. If another writer changed the file since
   our read, the write is rejected (`BlobPreconditionFailedError`) instead of
   silently overwriting it. Only when the store explicitly rejects the
   conditional header itself as unsupported does the code fall back to an
   unconditional put and rely on step 2; any other put error (access, auth,
   quota, 5xx, network) fails the request with `500` instead of being retried
   blindly.
2. **Verify-and-retry, up to 12 attempts.** After each put it re-reads the
   file and requires the new report's id **and** the id that was newest before
   the write to both be present. If either vanished it re-reads, merges every
   vanished id back in, and retries — up to **12 put attempts** (`MAX_ATTEMPTS`,
   attempt 1 + 11 retries).
3. **Capped exponential full jitter.** Before attempt `k` (k = 2..12) it sleeps
   `rand() * min(20 * 2^(k-1), 500)` ms — 0–40 ms before the first retry, then
   0–80, 0–160, 0–320 and 0–500 ms from the fifth retry on
   (`jitterForAttempt`). Full jitter spreads a retrying burst over the
   window instead of re-colliding it after a fixed delay.
4. **8 s wall-clock deadline.** `appendReport` takes a `deadlineMs` option
   (default `8000`) and an injectable clock (`now`). Before sleeping for a
   retry it checks the deadline; if it has passed it stops and returns
   `verified: false`. `vercel.json` sets no `maxDuration` (Vercel Hobby Node
   functions allow up to 300 s with Fluid compute), the simulated 20-writer
   burst at 12 attempts finishes in ≈ 4.9 s, and the deadline keeps a
   pathological store from holding the request open.
5. **Never 201 on an unverified write.** When the attempt budget or the
   deadline runs out, `appendReport` returns `{ verified: false }` and the
   handler answers **`503` with `Retry-After: 2`** and a JSON error body. The
   client (`shareReport`) maps `>= 500` to an error, so it shows the report as
   not shared and keeps its local copy with its local id, which can be retried.
   A duplicate report on retry is acceptable; a silent loss is not.
6. **Blob API 429 is retryable.** The Hobby blob rate limit is 25 advanced
   operations/second. A 429 from `put` means the write was refused, not lost,
   so it is retried inside the same attempt budget, waiting at least the
   `retryAfter` the SDK reports. Every other put error still throws.

If the file exists but cannot be read, a POST returns `500` rather than
overwriting a board it could not read.

Writes set `access: "private"` (the Blob store is configured for private
access; a public put fails with "Cannot use public access on a private
store") and `allowOverwrite: true`: the board is overwritten in place by
design, and `@vercel/blob` 2.9 refuses to overwrite an existing pathname
unless that flag is set.

**Measured in `api/reports.test.ts`'s simulated Vercel Blob (20 simultaneous
submissions, mean of 10 seeds, 8 s deadline, virtual clock):**

| Behaviour | Lost reports / 20 |
|---|---|
| Before: last-write-wins put, no retry | 19.0 |
| Verify-and-retry, 3 attempts (store without ETag), flat jitter | 11.9 |
| ETag `ifMatch`, flat jitter (10–40 ms), 3 attempts | 15.1 |
| ETag `ifMatch`, flat jitter, 6 attempts | 10.5 |
| ETag `ifMatch`, flat jitter, 8 attempts | 7.3 |
| ETag `ifMatch`, flat jitter, 10 attempts | 4.7 |
| ETag `ifMatch`, flat jitter, 12 attempts | 2.4 |
| ETag `ifMatch`, flat jitter, 16 attempts | 0.1 |
| ETag `ifMatch`, flat jitter, 20 attempts | 0.0 |
| ETag `ifMatch`, **capped exponential full jitter**, 6 attempts | 8.4 |
| ETag `ifMatch`, **capped exponential full jitter**, 8 attempts | 3.9 |
| ETag `ifMatch`, **capped exponential full jitter**, 10 attempts | 1.1 |
| ETag `ifMatch`, **capped exponential full jitter**, 12 attempts (production) | **0.0** (0 on every seed) |

Two simultaneous submissions (two people reporting the same machine at the
same moment) end with both reports stored; the simulation asserts that. The
20-writer burst at 12 attempts converges to 0 lost on all 10 seeds, inside the
8 s deadline (worst simulated wall clock ≈ 4.9 s). Residual caveats: the very
first write has no ETag to condition on, and a store that ignores `ifMatch`
degrades to last-write-wins (the verify pass still repairs it as long as the
attempt budget holds).

**Alternatives rejected (decision t_83587cc8, Option A chosen):**

- **Option B — one blob per report.** `GET /api/reports` is the hot read path
  (every client syncs, at most every 5 min). B would turn GET into one
  `list` (a Vercel Blob *advanced* operation; Hobby includes only 2,000/month)
  plus N `get` calls, and add pagination and retention/delete logic. Rejected
  on GET operation cost.
- **Option C — a database / KV store.** A paid add-on; off the table without
  Eddy's budget approval and not requested.

Option A costs nothing extra in steady state: only contended POSTs retry.

## Verification

- `npm test` — unit tests for `appendReport`, the capped exponential full
  jitter bounds, the 503 handler path, the 429 retry, and the concurrency
  simulation above (numbers are printed, the broken behaviour is only the
  "before" baseline).
- `npm run check:reports-api` — live checks: JSON-array GET, same-origin
  enforcement, server-generated ids, 200-char cap, invalid issue → `400`,
  repeated POSTs → `429` with `Retry-After`.
- `npm run check:live` — includes `GET /api/reports` returning a JSON array.
