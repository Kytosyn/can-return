import { put, head } from "@vercel/blob";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { randomUUID } from "node:crypto";

/**
 * Public RVM reports API using Vercel Blob.
 *
 * Stores all reports as a single JSON file in Blob storage.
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
 */

interface RvmReport {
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

// Simple per-IP rate limit. Module scope → survives on a warm lambda only,
// which is enough to blunt bulk spam without any persistent state.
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

async function loadReports(): Promise<RvmReport[]> {
  try {
    const exists = await head(BLOB_PATH).catch(() => null);
    if (!exists) return [];

    const res = await fetch(exists.url);
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data)) return [];
    return data.map(normalize).filter((r): r is RvmReport => r !== null);
  } catch {
    return [];
  }
}

async function saveReports(reports: RvmReport[]): Promise<void> {
  await put(BLOB_PATH, JSON.stringify(reports), {
    access: "public",
    contentType: "application/json",
    addRandomSuffix: false,
  });
}

function pruneExpired(reports: RvmReport[]): RvmReport[] {
  const cutoff = Date.now() - MAX_AGE_MS;
  return reports.filter((r) => new Date(r.createdAt).getTime() > cutoff);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    res.setHeader("Allow", "GET, POST, OPTIONS");
    return res.status(204).end();
  }

  try {
    if (req.method === "GET") {
      const reports = pruneExpired(await loadReports());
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

      // Load, append, prune, save
      const reports = pruneExpired(await loadReports());
      reports.unshift(report);
      if (reports.length > MAX_REPORTS) reports.length = MAX_REPORTS;
      await saveReports(reports);

      return res.status(201).json(report);
    }

    res.setHeader("Allow", "GET, POST, OPTIONS");
    return res.status(405).json({ error: "Method not allowed" });
  } catch (err: any) {
    console.error("Reports API error:", err?.message ?? err);
    return res.status(500).json({ error: "Internal server error" });
  }
}
