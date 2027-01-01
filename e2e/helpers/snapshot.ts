/**
 * The bundled return-point snapshot as the tests see it.
 *
 * Expected counts are read from `public/rvm-locations.json` — the same file the
 * app serves — so a refreshed snapshot updates the expectations instead of
 * breaking the suite.
 */
import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "./media";

export interface SnapshotLocation {
  id: number;
  name: string;
  address: string;
  postalCode?: string;
  lat: number;
  lng: number;
  status: string;
  hours?: string;
}

export interface ReturnPointSnapshot {
  scrapedAt: string;
  count: number;
  locations: SnapshotLocation[];
}

let cached: ReturnPointSnapshot | null = null;

export function snapshot(): ReturnPointSnapshot {
  if (!cached) {
    const file = path.join(REPO_ROOT, "public", "rvm-locations.json");
    cached = JSON.parse(fs.readFileSync(file, "utf8")) as ReturnPointSnapshot;
  }
  return cached;
}

/** Machines the map can draw (coordinates present and non-zero). */
export function mappablePoints(): SnapshotLocation[] {
  return snapshot().locations.filter((l) => l.lat && l.lng && l.lat !== 0 && l.lng !== 0);
}

const digits = (s: string | undefined) => (s ?? "").replace(/\D/g, "");

/** Exact 6-digit postal matches; `filterByPostal` returns these when any exist. */
export function byExactPostal(postal: string): SnapshotLocation[] {
  return snapshot().locations.filter((l) => digits(l.postalCode) === postal);
}

/** Points in a 3-digit sector (fallback when no exact 6-digit match exists). */
export function bySector(sector: string): SnapshotLocation[] {
  return snapshot().locations.filter((l) => digits(l.postalCode).startsWith(sector));
}

/** An exact postal code present in the snapshot, with how many machines it has. */
export function postalWithExactMatch(): { postal: string; count: number } {
  const counts = new Map<string, number>();
  for (const l of snapshot().locations) {
    const p = digits(l.postalCode);
    if (p.length === 6) counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  const [postal, count] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return { postal, count };
}

/**
 * A 6-digit postal code that is NOT an exact match in the snapshot but whose
 * 3-digit sector has machines — exercises the sector fallback.
 */
export function postalWithSectorFallback(): { postal: string; count: number } {
  const exact = new Set(snapshot().locations.map((l) => digits(l.postalCode)));
  const sectors = new Map<string, number>();
  for (const l of snapshot().locations) {
    const s = digits(l.postalCode).slice(0, 3);
    if (s.length === 3) sectors.set(s, (sectors.get(s) ?? 0) + 1);
  }
  for (const [sector, count] of [...sectors.entries()].sort((a, b) => b[1] - a[1])) {
    for (let n = 0; n < 1000; n++) {
      const candidate = `${sector}${String(n).padStart(3, "0")}`;
      if (!exact.has(candidate)) return { postal: candidate, count };
    }
  }
  throw new Error("no sector without an exact match in the snapshot");
}
