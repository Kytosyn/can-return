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
  shape. Same-origin only (`Origin` must match the deployment, else `403`);
  `rvmId` and `issue` are required (`400` otherwise).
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

## Concurrency and residual lost-update risk

All reports live in **one** Blob file, so a POST is a read-modify-write with
no cross-request transaction. `appendReport()` in `api/reports.ts` does two
things about that:

1. **Conditional write.** `head()` returns the blob's ETag on Vercel Blob and
   `put()` is sent with `ifMatch`. If another writer changed the file since
   our read, the write is rejected (`BlobPreconditionFailedError`) instead of
   silently overwriting it. Only when the store explicitly rejects the
   conditional header itself as unsupported does the code fall back to an
   unconditional put and rely on step 2; any other put error (access, auth,
   quota, 5xx, network) fails the request instead of being retried blindly.
2. **Verify-and-retry.** After each put it re-reads the file and requires the
   new report's id **and** the id that was newest before the write to both be
   present. If either vanished it waits a short jitter (10–40 ms), re-reads,
   merges every vanished id back in, and retries — at most **3 attempts**.

If the file exists but cannot be read, a POST returns `500` rather than
overwriting a board it could not read.

Writes set `access: "private"` (the Blob store is configured for private
access; a public put fails with "Cannot use public access on a private
store") and `allowOverwrite: true`: the board is overwritten in place by
design, and `@vercel/blob` 2.9 refuses to overwrite an existing pathname
unless that flag is set.

**Residual risk (measured in `api/reports.test.ts`'s simulated Vercel Blob,
20 simultaneous submissions, mean of 10 seeds):**

| Behaviour | Lost reports / 20 |
|---|---|
| Before: last-write-wins put, no retry | 19.0 |
| Verify-and-retry, 3 attempts (store without ETag) | 11.9 |
| ETag `ifMatch` + verify-and-retry, 3 attempts | 15.1 |
| ETag `ifMatch` + 20 attempts (evidence only, over the cap) | 0.0 |

Two simultaneous submissions (two people reporting the same machine at the
same moment) end with both reports stored; the simulation asserts that.
But a large simultaneous burst can still exhaust the 3 attempts and lose
reports, the very first write has no ETag to condition on, and a store that
ignores `ifMatch` degrades to last-write-wins. Without a database (or one
blob per report) the single-file design **reduces, but cannot eliminate**,
concurrent loss. Raising the attempt budget makes conditional writes converge
(at the cost of more Blob reads/writes and latency per POST); moving to a
per-report blob layout or a database is a design decision tracked on the
kanban board.

## Verification

- `npm test` — unit tests for `appendReport`, including the concurrency
  simulation above (numbers are printed, the broken behaviour is only the
  "before" baseline).
- `npm run check:reports-api` — live checks: JSON-array GET, same-origin
  enforcement, server-generated ids, 200-char cap, invalid issue → `400`,
  repeated POSTs → `429` with `Retry-After`.
- `npm run check:live` — includes `GET /api/reports` returning a JSON array.
