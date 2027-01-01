import { get, set } from "idb-keyval";
import type { GeoPosition, ReturnPoint, ReturnPointsCache } from "./types";

const CACHE_KEY = "bcrs:return-points";
const CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours

// Upstream: BCRS BTS (bts.bcrs.sg/api/v1) — the same data source that powers
// the official Return Right "find my nearest RVM" map (returnright.sg). It is
// an unofficial, undocumented endpoint with no SLA, so the bundled snapshot
// (public/rvm-locations.json) is kept as an offline fallback and any fallback
// result is flagged `stale` for the UI.
const API_BASE = "https://bts.bcrs.sg/api/v1";

/**
 * Fetch all RVM locations from the BCRS API and cache locally.
 */
async function fetchReturnPoints(): Promise<ReturnPoint[]> {
  const res = await fetch(`${API_BASE}/locations`, {
    headers: {
      "Cache-Control": "no-cache, no-store, must-revalidate",
      Pragma: "no-cache",
      Expires: "0",
    },
  });
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  const json = await res.json();
  const raw = Array.isArray(json.data) ? json.data : [];
  return raw.map(normaliseLocation);
}

/**
 * Fetch nearby RVMs from the BCRS API (server-side filtering).
 */
export async function fetchNearby(
  lat: number,
  lng: number,
  radiusKm = 10,
): Promise<ReturnPoint[]> {
  const res = await fetch(
    `${API_BASE}/locations/nearby?lat=${lat}&lng=${lng}&radius=${radiusKm}`,
  );
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  const json = await res.json();
  const raw = Array.isArray(json.data) ? json.data : [];
  return raw.map(normaliseLocation);
}

/**
 * Normalise a raw BCRS API location object into our ReturnPoint type.
 * The API shape may vary, so we handle common field name patterns.
 */
function normaliseLocation(raw: any): ReturnPoint {
  const lat = parseFloat(raw.latitude ?? raw.lat ?? 0);
  const lng = parseFloat(raw.longitude ?? raw.lng ?? 0);
  return {
    id: String(raw.id ?? raw._id ?? raw.locationId ?? ""),
    name: raw.locationName ?? raw.name ?? "Return Right Machine",
    address: raw.address ?? raw.streetAddress ?? "",
    postalCode: raw.postalCode ?? raw.postal ?? "",
    latitude: Number.isFinite(lat) ? lat : 0,
    longitude: Number.isFinite(lng) ? lng : 0,
    operatingHours: raw.rvmOpeningHours ?? raw.operatingHours ?? raw.hours ?? "",
    type: "rvm",
    isOperational: raw.status === "RUNNING",
    capacityPercent: raw.capacityPercent ?? raw.binLevel ?? null,
    status: raw.status ?? "",
  };
}

/**
 * Load the static scraped RVM snapshot as an offline fallback.
 *
 * Throws when the snapshot cannot be fetched, or when it comes back with a
 * missing or empty `locations` array — a 200 with no rows is a load failure,
 * not a valid "0 machines" answer, so the caller can show an honest error.
 * No sample or placeholder machines are ever returned.
 */
async function loadStaticFallback(): Promise<ReturnPoint[]> {
  const res = await fetch("/rvm-locations.json");
  if (!res.ok) throw new Error(`snapshot error: ${res.status}`);
  const json = await res.json();
  const locations = Array.isArray(json?.locations) ? json.locations : null;
  if (!locations || locations.length === 0) {
    throw new Error("snapshot has no locations");
  }
  return locations.map((l: any) => ({
    id: String(l.id),
    name: l.name,
    address: l.address,
    postalCode: l.postalCode,
    latitude: l.lat,
    longitude: l.lng,
    operatingHours: l.hours || "",
    type: "rvm" as const,
    isOperational: l.status === "RUNNING",
    capacityPercent: null,
    status: l.status || "",
  }));
}

/**
 * Load return points: use cache if fresh, otherwise fetch from API.
 * Falls back to stale cache if the network request fails.
 */
export async function loadReturnPoints(): Promise<ReturnPointsCache> {
  const cached = await get<ReturnPointsCache>(CACHE_KEY);
  const cachedPoints = cached && Array.isArray(cached.points) && cached.points.length > 0 ? cached.points : null;

  if (cached && cachedPoints && cached.lastSynced) {
    const age = Date.now() - new Date(cached.lastSynced).getTime();
    if (age < CACHE_MAX_AGE_MS) {
      return { ...cached, source: "cache", stale: false };
    }
  }

  try {
    const points = await fetchReturnPoints();
    if (points.length === 0) throw new Error("empty upstream response");
    const fresh: ReturnPointsCache = {
      lastSynced: new Date().toISOString(),
      points,
      source: "network",
      stale: false,
    };
    await set(CACHE_KEY, fresh);
    return fresh;
  } catch {
    if (cached && cachedPoints) {
      // Stale cache beats an empty screen — but say so.
      return { ...cached, points: cachedPoints, source: "cache", stale: true };
    }
    // Use the bundled snapshot as the offline fallback
    try {
      const fallback = await loadStaticFallback();
      return {
        lastSynced: new Date().toISOString(),
        points: fallback,
        source: "snapshot",
        stale: true,
      };
    } catch {
      // Both upstream and the bundled snapshot failed: say so honestly with
      // an empty result. Never substitute invented machines.
      return {
        lastSynced: null,
        points: [],
        source: "none",
        stale: true,
      };
    }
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
