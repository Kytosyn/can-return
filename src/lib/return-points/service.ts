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
 * Load the static scraped RVM data as an offline fallback.
 */
async function loadStaticFallback(): Promise<ReturnPoint[]> {
  try {
    const res = await fetch("/rvm-locations.json");
    if (!res.ok) return getSamplePoints();
    const json = await res.json();
    return (json.locations || []).map((l: any) => ({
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
  } catch {
    return getSamplePoints();
  }
}

/**
 * Load return points: use cache if fresh, otherwise fetch from API.
 * Falls back to stale cache if the network request fails.
 */
export async function loadReturnPoints(): Promise<ReturnPointsCache> {
  const cached = await get<ReturnPointsCache>(CACHE_KEY);
  const cachedPoints = cached && Array.isArray(cached.points) && cached.points.length > 0 ? cached.points : null;

  if (cached && cachedPoints) {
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
    const fallback = await loadStaticFallback();
    return {
      lastSynced: new Date().toISOString(),
      points: fallback,
      source: "snapshot",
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

/**
 * Sample data for development and offline fallback.
 */
function getSamplePoints(): ReturnPoint[] {
  return [
    {
      id: "rvm-001",
      name: "NTUC FairPrice — Ang Mo Kio Hub",
      address: "53 Ang Mo Kio Ave 3, #B2-10",
      postalCode: "569933",
      latitude: 1.3691,
      longitude: 103.8491,
      operatingHours: "08:00–22:00",
      type: "rvm",
      isOperational: true,
      capacityPercent: 72,
    },
    {
      id: "rvm-002",
      name: "Giant — Tampines Mall",
      address: "4 Tampines Central 5, #B1-12",
      postalCode: "529510",
      latitude: 1.3526,
      longitude: 103.9445,
      operatingHours: "09:00–21:30",
      type: "rvm",
      isOperational: true,
      capacityPercent: 45,
    },
    {
      id: "rvm-003",
      name: "Sheng Siong — Clementi Blk 328",
      address: "328 Clementi Ave 2, #01-188",
      postalCode: "120328",
      latitude: 1.3158,
      longitude: 103.7649,
      operatingHours: "07:00–23:00",
      type: "rvm",
      isOperational: true,
      capacityPercent: 90,
    },
    {
      id: "rvm-004",
      name: "Cheers — MRT Bugis",
      address: "200 Victoria St, #B1-K1",
      postalCode: "188021",
      latitude: 1.3008,
      longitude: 103.8554,
      operatingHours: "06:00–00:00",
      type: "rvm",
      isOperational: false,
      capacityPercent: null,
    },
    {
      id: "rvm-005",
      name: "Cold Storage — VivoCity",
      address: "1 HarbourFront Walk, #B2-25",
      postalCode: "098585",
      latitude: 1.2644,
      longitude: 103.8222,
      operatingHours: "09:00–22:00",
      type: "rvm",
      isOperational: true,
      capacityPercent: 30,
    },
  ];
}
