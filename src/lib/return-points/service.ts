import type { GeoPosition, ReturnPoint, ReturnPointsCache } from "./types";

/**
 * Return-point data is snapshot-only.
 *
 * The intended upstream — the unofficial BCRS BTS endpoint
 * (bts.bcrs.sg/api/v1/locations) — answered HTTP 403 on every path we can
 * reach (probed 2026-12-31 from two egress points; docs/ROADMAP.md decision 2).
 * The app therefore makes no live return-point request: it loads the bundled
 * snapshot public/rvm-locations.json and reports that file's `scrapedAt` as
 * the data date. See docs/ARCHITECTURE.md "Return-point snapshot" for the
 * refresh procedure.
 */
export const RVM_SNAPSHOT_URL = "/rvm-locations.json";

/** Badge i18n key for every status the snapshot can carry. */
const STATUS_KEYS: Record<string, string> = {
  RUNNING: "statusOnline",
  FULL: "statusFull",
  ERROR: "statusError",
  OFFLINE: "statusOffline",
  MAINTENANCE: "statusMaintenance",
  UNKNOWN: "statusUnknown",
};

/**
 * Map a raw snapshot status to its badge i18n key. Anything the snapshot does
 * not define (UNKNOWN, blank, an unseen value) shows "Unknown" — never the
 * green "Online" badge.
 */
export function statusKey(status?: string | null): string {
  const key = String(status ?? "").trim().toUpperCase();
  return STATUS_KEYS[key] ?? "statusUnknown";
}

export interface ParsedSnapshot {
  /** The snapshot file's `scrapedAt` — the capture date, never "now". */
  dataAsOf: string;
  points: ReturnPoint[];
}

/**
 * Validate and normalise the bundled snapshot payload. Throws when `scrapedAt`
 * is missing/invalid, when there are no locations, or when `count` disagrees
 * with `locations.length` (the same invariant scripts/check-live.mjs asserts).
 */
export function parseSnapshot(json: unknown): ParsedSnapshot {
  const doc = (json ?? {}) as Record<string, unknown>;
  const dataAsOf = typeof doc.scrapedAt === "string" ? doc.scrapedAt : "";
  if (!dataAsOf || Number.isNaN(Date.parse(dataAsOf))) {
    throw new Error("snapshot has no valid scrapedAt timestamp");
  }
  const raw = Array.isArray(doc.locations) ? (doc.locations as Record<string, unknown>[]) : [];
  if (raw.length === 0) throw new Error("snapshot has no locations");
  if (typeof doc.count === "number" && doc.count !== raw.length) {
    throw new Error(`snapshot count ${doc.count} does not match locations.length ${raw.length}`);
  }
  return { dataAsOf, points: raw.map(normaliseSnapshotLocation) };
}

function normaliseSnapshotLocation(l: Record<string, unknown>): ReturnPoint {
  const lat = Number(l.lat ?? l.latitude);
  const lng = Number(l.lng ?? l.longitude);
  const status = typeof l.status === "string" ? l.status : "";
  return {
    id: String(l.id ?? ""),
    name: String(l.name ?? "Return Right Machine"),
    address: String(l.address ?? ""),
    postalCode: String(l.postalCode ?? ""),
    latitude: Number.isFinite(lat) ? lat : 0,
    longitude: Number.isFinite(lng) ? lng : 0,
    operatingHours: String(l.hours ?? l.operatingHours ?? ""),
    type: "rvm",
    isOperational: status === "RUNNING",
    capacityPercent: null,
    status,
  };
}

/**
 * Calendar days since the snapshot was captured (UTC dates, so the number
 * matches the date shown beside it: "Data from 31 Aug 2026 · 123 days old" on
 * 1 Jan 2027). Returns null when either timestamp is unparseable; 0 if the
 * snapshot is dated in the future.
 */
export function snapshotAgeDays(dataAsOf: string, now: number | Date = Date.now()): number | null {
  const captured = Date.parse(dataAsOf);
  const nowMs = now instanceof Date ? now.getTime() : now;
  if (!Number.isFinite(captured) || !Number.isFinite(nowMs)) return null;
  const day = 86_400_000;
  return Math.max(0, Math.floor(nowMs / day) - Math.floor(captured / day));
}

/** Intl locale tag per app locale, so "31 Aug 2026" reads natively. */
const DATE_LOCALES: Record<string, string> = {
  en: "en-GB",
  zh: "zh-CN",
  ms: "ms-MY",
  ta: "ta-IN",
};

/**
 * Format the snapshot's capture date for the list header (e.g. "31 Aug 2026").
 * Formatted in UTC so the shown date matches `scrapedAt` on any device.
 */
export function formatSnapshotDate(dataAsOf: string, language?: string): string {
  const ms = Date.parse(dataAsOf);
  if (!Number.isFinite(ms)) return "";
  const base = String(language || "en").toLowerCase().split("-")[0];
  const tag = DATE_LOCALES[base] ?? "en-GB";
  try {
    return new Date(ms).toLocaleDateString(tag, {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

/**
 * Load return points from the bundled snapshot. The only request is a
 * same-origin read of the static /rvm-locations.json asset — never a
 * cross-origin call to bts.bcrs.sg.
 */
export async function loadReturnPoints(): Promise<ReturnPointsCache> {
  try {
    const res = await fetch(RVM_SNAPSHOT_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { dataAsOf, points } = parseSnapshot(await res.json());
    return {
      lastSynced: dataAsOf,
      dataAsOf,
      points,
      source: "snapshot",
      stale: true,
    };
  } catch (err) {
    console.warn("[return-points] bundled snapshot could not be loaded:", err);
    return {
      lastSynced: null,
      dataAsOf: null,
      points: [],
      source: "unavailable",
      stale: true,
    };
  }
}

/**
 * Get the device's current position with a just-in-time permission prompt.
 */
export function getCurrentPosition(): Promise<GeoPosition> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("Geolocation not supported"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        }),
      (err) => reject(err),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
    );
  });
}

/** Haversine distance in km */
export function distanceKm(
  a: GeoPosition,
  b: { latitude: number; longitude: number },
): number {
  const R = 6371;
  const dLat = ((b.latitude - a.latitude) * Math.PI) / 180;
  const dLon = ((b.longitude - a.longitude) * Math.PI) / 180;
  const lat1 = (a.latitude * Math.PI) / 180;
  const lat2 = (b.latitude * Math.PI) / 180;
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

/**
 * Sort return points by distance from a reference position.
 */
export function sortByDistance(
  points: ReturnPoint[],
  from: GeoPosition,
): (ReturnPoint & { distanceKm: number })[] {
  return points
    .map((p) => ({ ...p, distanceKm: distanceKm(from, p) }))
    .sort((a, b) => a.distanceKm - b.distanceKm);
}

/**
 * Filter return points by Singapore postal code.
 *
 * An exact 6-digit match wins; if no machine sits at that block we widen to the
 * 3-digit postal sector (the delivery district) rather than the old 2-digit
 * prefix, which spanned unrelated districts.
 */
export function filterByPostal(
  points: ReturnPoint[],
  postalCode: string,
): ReturnPoint[] {
  const digits = String(postalCode ?? "").replace(/\D/g, "");
  if (digits.length < 3) return points;
  const norm = (p: ReturnPoint) => String(p.postalCode ?? "").replace(/\D/g, "");
  if (digits.length === 6) {
    const exact = points.filter((p) => norm(p) === digits);
    if (exact.length > 0) return exact;
  }
  const sector = digits.slice(0, 3);
  return points.filter((p) => norm(p).startsWith(sector));
}
