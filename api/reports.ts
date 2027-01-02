import { put, head, get, BlobNotFoundError, BlobPreconditionFailedError, BlobServiceRateLimited } from "@vercel/blob";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { randomUUID } from "node:crypto";

/**
 * RVM reports API using Vercel Blob.
 *
 * Stores all reports as a single JSON file in Blob storage, written with
 * PRIVATE access and read only through authenticated `get()` calls from this
 * function. The blob store is configured as private, so a public `put` (or a
 * bare unauthenticated `fetch` of the blob URL) fails; reports are exposed
 * to the app only via `GET /api/reports`, never by blob URL.
 * Free tier: 500MB storage, 10GB bandwidth/month.
 *
 * Privacy: reports are anonymous. The API does not store user IDs, IP
 * addresses, cookies, or any client-supplied identifiers. An in-memory
 * counter keyed by a transient request IP is used only for rate limiting
 * and is never persisted or logged.
 *
 * Hardening:
 *  - POST is same-origin only (Origin header must match this deployment).
 *    No wildcard CORS headers are sent on any method.
 *  - `id` and `createdAt` are always generated server-side; client values
 *    are ignored.
 *  - Simple in-memory per-IP rate limit (RATE_LIMIT_MAX posts per window).
 *  - `description` is trimmed and capped at 200 characters; `rvmId` at 64.
 *  - Reports are pruned after 7 days (on read) and capped at MAX_REPORTS.
 *  - Reads use the authenticated SDK `get()` with private access and
 *    `useCache: false`, so every read is fresh from origin storage.
 *  - Writes send `allowOverwrite: true`: the board is overwritten in place by
 *    design, and @vercel/blob 2.9 rejects overwriting an existing path
 *    without it.
 *
 * Concurrency (see docs/API.md): this file is one JSON array, so a POST is a
 * read-modify-write with no cross-request transaction. Decided design
 * (Option A: keep the single file; no per-report blobs, no database):
 *  - When `head` returns an ETag (Vercel Blob does), `put` carries `ifMatch`,
 *    so a write that raced another writer is rejected with
 *    BlobPreconditionFailedError instead of silently overwriting it.
 *  - After every `put` (conditional or not) `appendReport` re-reads the file
 *    and requires the new report id AND the id that was newest before the
 *    write to both be present. If either vanished it re-reads, merges every
 *    vanished id back in, and retries — up to 12 attempts with capped
 *    exponential full jitter (0..min(20 * 2^(attempt-1), 500) ms before the
 *    attempt, so 0–40, 0–80, 0–160, 0–320 then 0–500 ms) and an 8 s
 *    wall-clock deadline. A Blob API 429 is retryable inside that budget; any
 *    other put error fails the request.
 *  - A write that still cannot be verified returns `verified: false` and the
 *    handler answers 503 with `Retry-After: 2`, never 201: the client keeps
 *    its local copy and can retry. A duplicate on retry is acceptable; a
 *    silent loss is not.
 *  - The very first write has no ETag to condition on, and a store that
 *    ignores `ifMatch` degrades to last-write-wins.
 */

export interface RvmReport {
  id: string;
  rvmId: string;
  issue: string;
  description?: string;
  createdAt: string;
}

const BLOB_PATH = "rvm-reports.json";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_REPORTS = 2000;
const MAX_DESCRIPTION_LEN = 200;
const MAX_RVM_ID_LEN = 64;
const VALID_ISSUES = ["full", "broken", "offline", "damaged", "slow", "other"];

// ---------------------------------------------------------------------------
// Blob store seam
// ---------------------------------------------------------------------------

/** Subset of @vercel/blob `head()` the API relies on. `etag` enables conditional writes. */
export interface BlobHead {
  url: string;
  etag?: string;
}

export interface BlobReadResponse {
  ok: boolean;
  status?: number;
  text(): Promise<string>;
}

export type BlobAccess = "public" | "private";

/**
 * The report store is private: blobs are written with private access and read
 * through the authenticated SDK `get()` — never a bare public URL fetch.
 * `BLOB_ACCESS` is applied to every put and read.
 */
export const BLOB_ACCESS: BlobAccess = "private";

export interface BlobPutOptions {
  access: BlobAccess;
  contentType: string;
  addRandomSuffix: false;
  /** The report board is overwritten in place by design; @vercel/blob 2.9+ refuses to overwrite a path unless this is true. */
  allowOverwrite?: boolean;
  /** Conditional overwrite: only write if the blob's current ETag matches. */
  ifMatch?: string;
}

export interface BlobReadOptions {
  access: BlobAccess;
  /** Bypass CDN caching and read the latest bytes from origin storage. */
  useCache?: boolean;
}

/** The Blob primitives the reports API needs. Injectable for tests. */
export interface ReportStore {
  head(path: string): Promise<BlobHead | null>;
  /** Authenticated read (SDK `get`) of a blob URL or pathname. Returns null when the blob does not exist. */
  get(urlOrPathname: string, options: BlobReadOptions): Promise<BlobReadResponse | null>;
  put(path: string, body: string, options: BlobPutOptions): Promise<unknown>;
}

function isBlobNotFound(err: unknown): boolean {
  return err instanceof BlobNotFoundError || /not_found|does not exist/i.test(String((err as Error)?.message ?? err));
}

function isPreconditionFailed(err: unknown): boolean {
  return (
    err instanceof BlobPreconditionFailedError ||
    /precondition failed|etag mismatch|precondition_failed/i.test(String((err as Error)?.message ?? err))
  );
}

/**
 * True only when the error says the conditional (`ifMatch`) part of the write
 * itself was rejected as unsupported — e.g. an older Blob API or an emulator
 * without conditional overwrite. Every other failure (access, auth, quota,
 * 5xx, network) must fail the request: blindly retrying it as an unconditional
 * put could clobber a concurrent writer and hides the real cause behind a
 * second, equally failing write.
 */
function isConditionalUnsupported(err: unknown): boolean {
  const msg = String((err as Error)?.message ?? err);
  return (
    /if[-_ ]?match|conditional[-_ ]?(write|overwrite|put)/i.test(msg) &&
    /not supported|unsupported|unknown|unrecognized|unexpected|invalid|bad request/i.test(msg)
  );
}

/**
 * True when the Blob API refused the write with a 429 (Hobby blob rate limit
 * is 25 advanced operations/second). The write definitely did not land, so it
 * is safe to retry within the attempt budget. `retryAfter` (seconds) is
 * returned when the SDK exposes it so the caller can wait at least that long.
 */
function rateLimitedRetryAfterMs(err: unknown): number | null {
  const e = err as { retryAfter?: unknown; status?: unknown; statusCode?: unknown; message?: string };
  const isRateLimited =
    (typeof BlobServiceRateLimited === "function" && err instanceof BlobServiceRateLimited) ||
    e?.status === 429 ||
    e?.statusCode === 429 ||
    /too many requests|rate[-_ ]?limit|\b429\b/i.test(String(e?.message ?? err));
  if (!isRateLimited) return null;
  const seconds = Number(e?.retryAfter);
  return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : 0;
}

/** Production store: @vercel/blob head/get/put, all authenticated (private). Exported for tests. */
export const blobStore: ReportStore = {
  head: async (path) => {
    try {
      const blob = await head(path);
      return { url: blob.url, etag: blob.etag };
    } catch (err) {
      // A missing file is a legitimate empty state; any other error must not be
      // mistaken for "no reports" (that would let a write wipe the file).
      if (isBlobNotFound(err)) return null;
      throw err;
    }
  },
  get: async (urlOrPathname, options) => {
    // Private blobs cannot be fetched by URL; get() sends the auth header and
    // useCache: false appends ?cache=0 so a read right after a put is fresh.
    const result = await get(urlOrPathname, { access: options.access, useCache: options.useCache ?? false });
    if (!result) return null;
    if (result.statusCode !== 200) return { ok: false, status: result.statusCode, text: async () => "" };
    const body = await new Response(result.stream).text();
    return { ok: true, status: 200, text: async () => body };
  },
  put: (path, body, options) => put(path, body, options),
};

// ---------------------------------------------------------------------------
// Read helpers
// ---------------------------------------------------------------------------

/** Simple per-IP rate limit. Module scope → survives on a warm lambda only,
 * which is enough to blunt bulk spam without any persistent state. */
const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const rateHits = new Map<string, number[]>();

function rateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  // Drop stale buckets so the map cannot grow without bound on a warm instance.
  if (rateHits.size > 500) {
    for (const [k, times] of rateHits) {
      if (times.every((t) => now - t > RATE_LIMIT_WINDOW_MS)) rateHits.delete(k);
    }
  }
  const recent = (rateHits.get(ip) ?? []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX) {
    const oldest = recent[0];
    rateHits.set(ip, recent);
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - oldest)) / 1000)) };
  }
  recent.push(now);
  rateHits.set(ip, recent);
  return { allowed: true, retryAfterSec: 0 };
}

function clientIp(req: VercelRequest): string {
  const fwd = req.headers["x-forwarded-for"];
  const raw = Array.isArray(fwd) ? fwd[0] : fwd;
  if (raw) return String(raw).split(",")[0].trim();
  return req.socket?.remoteAddress ?? "unknown";
}

/** Origin of this deployment, derived from the request host. */
function selfOrigin(req: VercelRequest): string | null {
  const proto = String(req.headers["x-forwarded-proto"] ?? "https").split(",")[0].trim();
  const hostHeader = req.headers["x-forwarded-host"] ?? req.headers.host;
  const host = String(Array.isArray(hostHeader) ? hostHeader[0] : hostHeader ?? "").split(",")[0].trim();
  return host ? `${proto}://${host}` : null;
}

/**
 * POST is only accepted from the app's own origin. Browsers send an Origin
 * header on every POST; a missing or foreign Origin is rejected.
 */
function isSameOrigin(req: VercelRequest): boolean {
  const self = selfOrigin(req);
  const origin = req.headers.origin;
  if (!self || typeof origin !== "string") return false;
  return origin === self;
}

/** Normalise stored rows: keep only known fields (drops legacy `confirmations`). */
function normalize(raw: unknown): RvmReport | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.rvmId !== "string" || typeof r.issue !== "string" || typeof r.createdAt !== "string") {
    return null;
  }
  if (!VALID_ISSUES.includes(r.issue)) return null;
  return {
    id: r.id,
    rvmId: r.rvmId.slice(0, MAX_RVM_ID_LEN),
    issue: r.issue,
    ...(typeof r.description === "string" && r.description ? { description: r.description.slice(0, MAX_DESCRIPTION_LEN) } : {}),
    createdAt: r.createdAt,
  };
}

interface ReportSnapshot {
  reports: RvmReport[];
  etag?: string;
}

/**
 * Read and normalise the report file.
 *
 * Throws when the file exists but cannot be read or parsed, so a write can
 * never mistake a transient read failure for an empty board and overwrite
 * every stored report. A missing file returns an empty snapshot, not an error.
 */
async function readSnapshot(store: ReportStore): Promise<ReportSnapshot> {
  const exists = await store.head(BLOB_PATH);
  if (!exists) return { reports: [] };

  const res = await store.get(exists.url, { access: BLOB_ACCESS, useCache: false });
  if (!res || !res.ok) throw new Error(`reports blob read failed (HTTP ${res?.status ?? "unknown"})`);
  const data = JSON.parse(await res.text()) as unknown;
  if (!Array.isArray(data)) throw new Error("reports blob is not a JSON array");
  return {
    reports: data.map(normalize).filter((r): r is RvmReport => r !== null),
    ...(exists.etag ? { etag: exists.etag } : {}),
  };
}

/** GET path: unreadable board reads as empty (as before), never an error. */
async function loadReports(store: ReportStore = blobStore): Promise<RvmReport[]> {
  try {
    return (await readSnapshot(store)).reports;
  } catch {
    return [];
  }
}

function pruneExpired(reports: RvmReport[], now: number = Date.now()): RvmReport[] {
  const cutoff = now - MAX_AGE_MS;
  return reports.filter((r) => new Date(r.createdAt).getTime() > cutoff);
}

/**
 * Dedupe by id, newest first (createdAt desc, stable), drop reports older
 * than 7 days, cap at MAX_REPORTS.
 */
function finalize(reports: RvmReport[], now: number = Date.now()): RvmReport[] {
  const seen = new Set<string>();
  const unique: RvmReport[] = [];
  for (const r of reports) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    unique.push(r);
  }
  const fresh = pruneExpired(unique, now);
  const time = (r: RvmReport) => {
    const t = new Date(r.createdAt).getTime();
    return Number.isFinite(t) ? t : -Infinity;
  };
  fresh.sort((a, b) => time(b) - time(a));
  return fresh.length > MAX_REPORTS ? fresh.slice(0, MAX_REPORTS) : fresh;
}

// ---------------------------------------------------------------------------
// Append (read-modify-write with conditional write + verify-and-retry)
// ---------------------------------------------------------------------------

export interface AppendOptions {
  /** Maximum put attempts, including the first. Default 12. */
  maxAttempts?: number;
  /**
   * Jitter in milliseconds to wait before `attempt` (the 1-based put attempt
   * about to be made; 2 = first retry). Default: capped exponential full
   * jitter, `rand() * min(20 * 2^(attempt-1), 500)`.
   */
  jitterMs?: (attempt: number) => number;
  /** Sleep implementation. Injectable so tests can drive a virtual clock. */
  sleep?: (ms: number) => Promise<void>;
  /** Wall-clock deadline for the whole append, in milliseconds. Default 8000. */
  deadlineMs?: number;
  /** Clock in epoch milliseconds. Injectable so tests can drive a virtual clock. */
  now?: () => number;
}

export interface AppendResult {
  /** Reports as last written / merged by this call. */
  reports: RvmReport[];
  /** Number of put attempts used (1..maxAttempts). */
  attempts: number;
  /** True when the final re-read confirmed the new report and the previous newest report both survived. */
  verified: boolean;
}

const MAX_ATTEMPTS = 12;
const DEFAULT_DEADLINE_MS = 8000;
const BASE_JITTER_MS = 20;
const MAX_JITTER_MS = 500;

/**
 * Capped exponential full jitter for the attempt about to be made
 * (attempt 2 = first retry, 3 = second retry, ...): a random sleep in
 * [0, min(20 * 2^(attempt-1), 500)] ms → 0–40 ms on the first retry, then
 * 0–80, 0–160, 0–320 and 0–500 ms from the fifth retry on. Full jitter spreads
 * a burst of retrying writers over the window instead of making them collide
 * again after a fixed delay.
 */
export function jitterForAttempt(attempt: number, rand: () => number = Math.random): number {
  const cap = Math.min(BASE_JITTER_MS * 2 ** Math.max(0, attempt - 1), MAX_JITTER_MS);
  return rand() * cap;
}

/**
 * Append one report to the shared Blob file.
 *
 * 1. Read the file (throw if it exists but cannot be read).
 * 2. Put the file with the new report first. When the store returns an ETag,
 *    the put is conditional (`ifMatch`), so a concurrent writer that got in
 *    first causes a precondition failure instead of a silent overwrite.
 * 3. Re-read and require the new report id AND the id that was newest before
 *    this write to both be present. If not, wait a capped exponential full
 *    jitter, re-read the file, merge every id that vanished back in, and
 *    retry — up to 12 attempts, and never past the wall-clock deadline
 *    (default 8 s).
 *
 * A precondition failure or a Blob API 429 means the write definitely did not
 * land, so it is retried within the same budget. Any other put error throws.
 *
 * Returns `verified: false` when the attempt budget or the deadline runs out
 * before a write can be confirmed; the handler turns that into a 503 so the
 * client never shows an unverified report as shared.
 */
export async function appendReport(
  store: ReportStore,
  report: RvmReport,
  options: AppendOptions = {},
): Promise<AppendResult> {
  const maxAttempts = Math.max(1, Math.floor(options.maxAttempts ?? MAX_ATTEMPTS));
  const deadlineMs = Math.max(0, options.deadlineMs ?? DEFAULT_DEADLINE_MS);
  const clock = options.now ?? Date.now;
  const startedAt = clock();
  const jitterMs = options.jitterMs ?? ((attempt: number) => jitterForAttempt(attempt));
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = startedAt;

  const initial = await readSnapshot(store);
  // The report that was first (newest) before this write. Required to survive
  // every attempt, together with our own report.
  const anchorId = pruneExpired(initial.reports, now)[0]?.id ?? null;

  let candidate = finalize([report, ...initial.reports], now);
  let etag = initial.etag;
  /** Floor for the next sleep, set when the Blob API tells us how long to wait. */
  let minRetryDelayMs = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (attempt > 1) {
      // Before sleeping/retrying: if the deadline has passed, stop and report
      // the write as unverified rather than holding the request open.
      if (clock() - startedAt >= deadlineMs) {
        return { reports: candidate, attempts: attempt - 1, verified: false };
      }
      // Wait a jittered backoff for this attempt, then re-read, so a retry
      // writes against the current file and ETag rather than the state we saw
      // before sleeping.
      const delay = Math.max(jitterMs(attempt), minRetryDelayMs);
      minRetryDelayMs = 0;
      await sleep(delay);
      const fresh = await readSnapshot(store);
      candidate = finalize([report, ...candidate, ...fresh.reports], now);
      etag = fresh.etag;
    }

    const body = JSON.stringify(candidate);
    let rejected = false;
    const putOptions: BlobPutOptions = {
      access: BLOB_ACCESS,
      contentType: "application/json",
      addRandomSuffix: false,
      allowOverwrite: true,
      ...(etag ? { ifMatch: etag } : {}),
    };
    try {
      await store.put(BLOB_PATH, body, putOptions);
    } catch (err) {
      const retryAfterMs = rateLimitedRetryAfterMs(err);
      if (isPreconditionFailed(err)) {
        // Another writer changed the file between our read and put. Our write
        // definitely did not land, so there is nothing to verify — retry.
        rejected = true;
      } else if (retryAfterMs !== null) {
        // Blob API 429 (rate limited): the write was refused, not lost. Retry
        // within the budget, waiting at least as long as the API asked.
        console.warn("Reports API: blob put rate limited, retrying:", (err as Error)?.message ?? err);
        rejected = true;
        minRetryDelayMs = retryAfterMs;
      } else if (etag && isConditionalUnsupported(err)) {
        // The store rejected the conditional header itself (not a lost race):
        // fall back to an unconditional put and let the verify pass below
        // detect and repair any lost update.
        console.warn("Reports API: conditional put unsupported, retrying unconditionally:", (err as Error)?.message ?? err);
        await store.put(BLOB_PATH, body, { ...putOptions, ifMatch: undefined });
      } else {
        // Any other failure (access, auth, quota, 5xx, network) fails the
        // request. An unconditional retry here would hide the real error and
        // could clobber a concurrent writer.
        throw err;
      }
    }

    if (rejected) {
      if (attempt < maxAttempts) continue;
      return { reports: candidate, attempts: attempt, verified: false };
    }

    // Verify: re-read the file. Both the new report and the id that was newest
    // before this write must still be present.
    let after: ReportSnapshot | null = null;
    try {
      after = await readSnapshot(store);
    } catch {
      after = null;
    }
    const stored = after?.reports ?? [];
    const hasOwn = stored.some((r) => r.id === report.id);
    const hasAnchor = anchorId === null || stored.some((r) => r.id === anchorId);

    if (hasOwn && hasAnchor) {
      return { reports: finalize(stored, now), attempts: attempt, verified: true };
    }

    // Something else wrote over us: merge back everything we wrote plus
    // whatever is in the file now. The next attempt re-reads before it writes.
    candidate = finalize([report, ...candidate, ...stored], now);
  }

  return { reports: candidate, attempts: maxAttempts, verified: false };
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

export interface ReportsHandlerDeps {
  /** Blob store to append to. Defaults to the production `blobStore`. */
  store?: ReportStore;
  /** appendReport options (attempt budget, deadline, clock). Defaults to production values. */
  appendOptions?: AppendOptions;
}

/**
 * Build the `/api/reports` handler. The default export is `createHandler()`,
 * wired to the production Blob store; the factory exists so tests can drive
 * the handler against a deterministic store and clock.
 */
export function createHandler(deps: ReportsHandlerDeps = {}) {
  const store = deps.store ?? blobStore;
  const appendOptions = deps.appendOptions;

  return async function reportsHandler(req: VercelRequest, res: VercelResponse) {
    res.setHeader("Cache-Control", "no-store");

    if (req.method === "OPTIONS") {
      res.setHeader("Allow", "GET, POST, OPTIONS");
      return res.status(204).end();
    }

    try {
      if (req.method === "GET") {
        const reports = pruneExpired(await loadReports(store));
        return res.status(200).json(reports);
      }

      if (req.method === "POST") {
        if (!isSameOrigin(req)) {
          return res.status(403).json({ error: "Cross-origin report submissions are not allowed" });
        }

        const limit = rateLimit(clientIp(req));
        if (!limit.allowed) {
          res.setHeader("Retry-After", String(limit.retryAfterSec));
          return res.status(429).json({ error: "Too many reports — try again later" });
        }

        const body = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : null;
        const rvmId = typeof body?.rvmId === "string" || typeof body?.rvmId === "number" ? String(body.rvmId).trim() : "";
        const issue = typeof body?.issue === "string" ? body.issue : "";

        if (!rvmId || !issue) {
          return res.status(400).json({ error: "rvmId and issue are required" });
        }
        if (rvmId.length > MAX_RVM_ID_LEN) {
          return res.status(400).json({ error: `rvmId must be at most ${MAX_RVM_ID_LEN} characters` });
        }
        if (!VALID_ISSUES.includes(issue)) {
          return res.status(400).json({ error: "Invalid issue type" });
        }

        // Client-supplied id / createdAt are ignored on purpose.
        const report: RvmReport = {
          id: randomUUID(),
          rvmId,
          issue,
          ...(typeof body?.description === "string" && body.description.trim()
            ? { description: body.description.trim().slice(0, MAX_DESCRIPTION_LEN) }
            : {}),
          createdAt: new Date().toISOString(),
        };

        // Read, append, prune, conditional/verified write (see appendReport).
        const result = await appendReport(store, report, appendOptions);

        // Never answer 201 for a write we could not confirm: the client would
        // show it as shared while it may be missing from the board. 503 (not
        // 500) tells the client this is retryable; its local copy is kept.
        if (!result.verified) {
          res.setHeader("Retry-After", "2");
          return res.status(503).json({ error: "Report could not be saved right now — please retry" });
        }

        return res.status(201).json(report);
      }

      res.setHeader("Allow", "GET, POST, OPTIONS");
      return res.status(405).json({ error: "Method not allowed" });
    } catch (err: any) {
      console.error("Reports API error:", err?.message ?? err);
      return res.status(500).json({ error: "Internal server error" });
    }
  };
}

export default createHandler();
