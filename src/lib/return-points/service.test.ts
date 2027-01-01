import { afterEach, describe, expect, it, vi } from "vitest";
import {
  RVM_SNAPSHOT_URL,
  distanceKm,
  filterByPostal,
  formatSnapshotDate,
  loadReturnPoints,
  parseSnapshot,
  snapshotAgeDays,
  sortByDistance,
  statusKey,
} from "./service";
import type { ReturnPoint } from "./types";
import snapshotDoc from "../../../public/rvm-locations.json";
import en from "../../i18n/locales/en.json";
import zh from "../../i18n/locales/zh.json";
import ms from "../../i18n/locales/ms.json";
import ta from "../../i18n/locales/ta.json";

const SCRAPED_AT = "2026-08-31T17:57:33Z";
const LOCALES: Record<string, Record<string, unknown>> = { en, zh, ms, ta };

function point(id: string, postalCode: string, latitude = 1.35, longitude = 103.85): ReturnPoint {
  return {
    id,
    name: `Machine ${id}`,
    address: `${id} Test Street`,
    postalCode,
    latitude,
    longitude,
    operatingHours: "08:00–22:00",
    type: "rvm",
    isOperational: true,
    capacityPercent: null,
  };
}

const POINTS = [
  point("ang-mo-kio-hub", "569933", 1.3691, 103.8491),
  point("ang-mo-kio-block", "569001", 1.3702, 103.8498),
  point("ang-mo-kio-other-sector", "560123", 1.3612, 103.8495),
  point("tampines", "529510", 1.3526, 103.9445),
  point("clementi", "120328", 1.3158, 103.7649),
  point("bugis", "188021", 1.3008, 103.8554),
];

const ids = (points: ReturnPoint[]) => points.map((p) => p.id);

describe("filterByPostal — exact 6-digit match first", () => {
  it("returns only the exact 6-digit match, not the rest of the sector", () => {
    expect(ids(filterByPostal(POINTS, "569933"))).toEqual(["ang-mo-kio-hub"]);
  });

  it("ignores spaces and punctuation in the entered postal code", () => {
    expect(ids(filterByPostal(POINTS, " 569-933 "))).toEqual(["ang-mo-kio-hub"]);
  });

  it("normalises point postal codes with spacing before comparing", () => {
    const points = [point("spaced", "56 99 33")];
    expect(ids(filterByPostal(points, "569933"))).toEqual(["spaced"]);
  });
});

describe("filterByPostal — widens to the 3-digit sector when no exact match", () => {
  it("falls back to the 3-digit postal sector (569xx), not the 2-digit prefix", () => {
    expect(ids(filterByPostal(POINTS, "569000"))).toEqual(["ang-mo-kio-hub", "ang-mo-kio-block"]);
  });

  it("a 3-digit sector input matches that sector", () => {
    expect(ids(filterByPostal(POINTS, "560"))).toEqual(["ang-mo-kio-other-sector"]);
    expect(ids(filterByPostal(POINTS, "529"))).toEqual(["tampines"]);
  });

  it("a 2-digit prefix does not narrow to a half-sector: it spans the whole 2-digit range", () => {
    // 56xxxx covers 560123 and 569xxx — the 3-digit sector widening is what keeps
    // unrelated districts (e.g. 52 Tampines) out once 3+ digits are given.
    expect(ids(filterByPostal(POINTS, "56"))).toContain("ang-mo-kio-other-sector");
    expect(filterByPostal(POINTS, "56")).toHaveLength(POINTS.length);
  });

  it("returns an empty list when nothing matches the sector", () => {
    expect(filterByPostal(POINTS, "999999")).toEqual([]);
    expect(filterByPostal(POINTS, "999")).toEqual([]);
  });
});

describe("filterByPostal — no or too-short input", () => {
  it("returns all points unchanged for empty input", () => {
    expect(filterByPostal(POINTS, "")).toEqual(POINTS);
  });

  it("returns all points when fewer than 3 digits are given", () => {
    expect(filterByPostal(POINTS, "5")).toEqual(POINTS);
    expect(filterByPostal(POINTS, "12")).toEqual(POINTS);
    expect(filterByPostal(POINTS, "  ")).toEqual(POINTS);
    expect(filterByPostal(POINTS, "abc")).toEqual(POINTS);
  });

  it("ignores points with a missing or non-numeric postal code when filtering", () => {
    const points = [point("no-postal", ""), point("unknown", "N/A"), point("amk", "569933")];
    expect(ids(filterByPostal(points, "569933"))).toEqual(["amk"]);
    expect(ids(filterByPostal(points, "569000"))).toEqual(["amk"]);
  });
});

describe("distance helpers used by the nearby list", () => {
  it("distanceKm is ~0 for the same point and symmetric", () => {
    const a = { latitude: 1.3691, longitude: 103.8491 };
    const b = { latitude: 1.3521, longitude: 103.8198 };
    expect(distanceKm(a, a)).toBeCloseTo(0, 5);
    expect(distanceKm(a, b)).toBeCloseTo(distanceKm(b, a), 6);
    expect(distanceKm(a, b)).toBeGreaterThan(1);
    expect(distanceKm(a, b)).toBeLessThan(10);
  });

  it("sortByDistance orders nearest first without mutating the input", () => {
    const from = { latitude: 1.3691, longitude: 103.8491 };
    const sorted = sortByDistance(POINTS, from);
    expect(sorted[0].id).toBe("ang-mo-kio-hub");
    expect(sorted.map((p) => p.distanceKm)).toEqual(
      [...sorted.map((p) => p.distanceKm)].sort((x, y) => x - y),
    );
    expect(POINTS.every((p) => !("distanceKm" in p))).toBe(true);
  });
});

describe("parseSnapshot — the snapshot keeps its own capture date", () => {
  it("reports scrapedAt as dataAsOf, never the current time", () => {
    const parsed = parseSnapshot(snapshotDoc);
    expect(parsed.dataAsOf).toBe(SCRAPED_AT);
    expect(parsed.dataAsOf).not.toBe(new Date().toISOString());
    expect(new Date(parsed.dataAsOf).getTime()).toBeLessThan(Date.parse("2026-09-01T00:00:00Z"));
    expect(parsed.points.length).toBe(snapshotDoc.count);
  });

  it("keeps the raw status on every machine", () => {
    const { points } = parseSnapshot(snapshotDoc);
    // The snapshot stores one status lower-case ("offline"); statusKey() upper-cases it.
    const statuses = new Set(points.map((p) => String(p.status).toUpperCase()));
    expect(statuses).toEqual(new Set(["RUNNING", "FULL", "ERROR", "OFFLINE", "MAINTENANCE", "UNKNOWN"]));
    expect(points.every((p) => p.isOperational === (p.status === "RUNNING"))).toBe(true);
  });

  it("keeps both UNKNOWN machines from the bundled snapshot", () => {
    const { points } = parseSnapshot(snapshotDoc);
    const unknown = points.filter((p) => p.status === "UNKNOWN");
    expect(unknown.map((p) => p.id).sort()).toEqual(["3067", "3069"]);
    expect(unknown.map((p) => p.name).sort()).toEqual([
      "Lasalle College of the Arts",
      "Nanyang Academy of Fine Arts",
    ]);
  });

  it("rejects a snapshot without a valid scrapedAt, without locations, or with a wrong count", () => {
    const two = { ...snapshotDoc, locations: snapshotDoc.locations.slice(0, 2), count: 2 };
    expect(parseSnapshot(two).dataAsOf).toBe(SCRAPED_AT);
    expect(() => parseSnapshot({ ...two, scrapedAt: "" })).toThrow(/scrapedAt/);
    expect(() => parseSnapshot({ ...two, scrapedAt: "yesterday" })).toThrow(/scrapedAt/);
    expect(() => parseSnapshot({ ...two, locations: [] })).toThrow(/no locations/);
    expect(() => parseSnapshot({ ...two, count: 3 })).toThrow(/count/);
    expect(() => parseSnapshot(null)).toThrow(/scrapedAt/);
  });
});

describe("loadReturnPoints — snapshot-only, no upstream request", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("requests only the same-origin snapshot and reports its scrapedAt", async () => {
    const fetchMock = vi.fn(async (_url: string) => ({ ok: true, json: async () => snapshotDoc }));
    vi.stubGlobal("fetch", fetchMock);

    const cache = await loadReturnPoints();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(RVM_SNAPSHOT_URL);
    expect(fetchMock.mock.calls.map((c) => String(c[0])).join(" ")).not.toMatch(/bts\.bcrs\.sg|returnright\.sg/);
    expect(cache.source).toBe("snapshot");
    expect(cache.stale).toBe(true);
    expect(cache.lastSynced).toBe(SCRAPED_AT);
    expect(cache.dataAsOf).toBe(SCRAPED_AT);
    expect(cache.points.length).toBe(snapshotDoc.count);
  });
});

describe("loadReturnPoints — an unloadable snapshot is an honest empty result", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const NONE = { points: [], source: "none", stale: true, lastSynced: null, dataAsOf: null };

  it("returns source none with no points when the snapshot 404s (no sample machines)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })));
    const cache = await loadReturnPoints();
    expect(cache).toEqual(NONE);
    expect(JSON.stringify(cache)).not.toMatch(/rvm-00|NTUC|Giant|Sheng Siong|Cheers|Cold Storage/);
  });

  it("returns source none when fetching the snapshot throws (offline)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("network down"); }));
    const cache = await loadReturnPoints();
    expect(cache).toEqual(NONE);
  });

  it("treats a 200 snapshot with an empty locations array as a failure, not 0 machines", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ scrapedAt: SCRAPED_AT, count: 0, locations: [] }) })));
    const cache = await loadReturnPoints();
    expect(cache).toEqual(NONE);
  });

  it("treats a 200 snapshot with no locations array as a failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ count: 0 }) })));
    const cache = await loadReturnPoints();
    expect(cache).toEqual(NONE);
  });

  it("treats a 200 snapshot whose locations is not an array as a failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ scrapedAt: SCRAPED_AT, locations: "nope" }) })));
    const cache = await loadReturnPoints();
    expect(cache).toEqual(NONE);
  });

  it("treats a snapshot without scrapedAt as a failure (the UI cannot state its age)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ count: 1, locations: [{ id: 42, name: "Real Machine", lat: 1.35, lng: 103.85, status: "RUNNING" }] }) })));
    const cache = await loadReturnPoints();
    expect(cache).toEqual(NONE);
  });

  it("still uses a valid snapshot and carries its scrapedAt", async () => {
    const row = { id: 42, name: "Real Machine", address: "1 Real Street", postalCode: "123456", lat: 1.35, lng: 103.85, hours: "08:00–22:00", status: "RUNNING" };
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ scrapedAt: SCRAPED_AT, count: 1, locations: [row] }) })));
    const cache = await loadReturnPoints();
    expect(cache.source).toBe("snapshot");
    expect(cache.stale).toBe(true);
    expect(cache.lastSynced).toBe(SCRAPED_AT);
    expect(cache.dataAsOf).toBe(SCRAPED_AT);
    expect(cache.points).toHaveLength(1);
    expect(cache.points[0].id).toBe("42");
    expect(cache.points[0].status).toBe("RUNNING");
    expect(cache.points[0].capacityPercent).toBeNull();
  });
});

describe("statusKey — UNKNOWN never renders as Online", () => {
  it("maps each snapshot status to its own badge key", () => {
    expect(statusKey("RUNNING")).toBe("statusOnline");
    expect(statusKey("FULL")).toBe("statusFull");
    expect(statusKey("ERROR")).toBe("statusError");
    expect(statusKey("OFFLINE")).toBe("statusOffline");
    expect(statusKey("MAINTENANCE")).toBe("statusMaintenance");
    expect(statusKey("UNKNOWN")).toBe("statusUnknown");
    expect(statusKey(" unknown ")).toBe("statusUnknown");
    expect(statusKey("offline")).toBe("statusOffline");
  });

  it("falls back to statusUnknown for blank or unrecognised statuses, never statusOnline", () => {
    expect(statusKey("")).toBe("statusUnknown");
    expect(statusKey(undefined)).toBe("statusUnknown");
    expect(statusKey("SOMETHING_NEW")).toBe("statusUnknown");
  });

  it("maps the 2 UNKNOWN snapshot machines to statusUnknown", () => {
    const unknown = snapshotDoc.locations.filter((l) => l.status === "UNKNOWN");
    expect(unknown.length).toBe(2);
    for (const machine of unknown) {
      expect(statusKey(machine.status), machine.name).toBe("statusUnknown");
    }
  });

  it("every status in the bundled snapshot has a non-empty badge label in all four locales", () => {
    const statuses = new Set(snapshotDoc.locations.map((l) => String(l.status)));
    expect(statuses.has("UNKNOWN")).toBe(true);
    for (const status of statuses) {
      const key = statusKey(status);
      if (status !== "RUNNING") expect(key, status).not.toBe("statusOnline");
      for (const [locale, dict] of Object.entries(LOCALES)) {
        const nearby = dict.nearby as Record<string, string>;
        expect(typeof nearby[key], `${locale} nearby.${key}`).toBe("string");
        expect(nearby[key].trim().length, `${locale} nearby.${key}`).toBeGreaterThan(0);
      }
    }
  });
});

describe("snapshot date and age shown in the Nearby header", () => {
  it("snapshotAgeDays counts calendar days since scrapedAt", () => {
    expect(snapshotAgeDays(SCRAPED_AT, new Date("2027-01-01T00:00:00Z"))).toBe(123);
    expect(snapshotAgeDays(SCRAPED_AT, new Date("2027-01-01T12:00:00Z"))).toBe(123);
    expect(snapshotAgeDays(SCRAPED_AT, new Date("2026-09-01T00:00:00Z"))).toBe(1);
    expect(snapshotAgeDays(SCRAPED_AT, new Date("2026-08-31T23:59:59Z"))).toBe(0);
    expect(snapshotAgeDays(SCRAPED_AT, new Date("2026-08-01T00:00:00Z"))).toBe(0);
    expect(snapshotAgeDays("not-a-date", new Date("2027-01-01T00:00:00Z"))).toBeNull();
  });

  it("formatSnapshotDate renders the capture date, not today", () => {
    expect(formatSnapshotDate(SCRAPED_AT, "en")).toBe("31 Aug 2026");
    expect(formatSnapshotDate(SCRAPED_AT, "zh")).toContain("2026");
    expect(formatSnapshotDate(SCRAPED_AT, "ms")).toContain("2026");
    expect(formatSnapshotDate(SCRAPED_AT, "ta")).toContain("2026");
    expect(formatSnapshotDate(SCRAPED_AT, "en")).not.toBe(formatSnapshotDate(new Date().toISOString(), "en"));
    expect(formatSnapshotDate("", "en")).toBe("");
  });

  it("the old /rvm-locations.json really is the 31 Aug 2026 snapshot", () => {
    expect(snapshotDoc.scrapedAt).toBe(SCRAPED_AT);
    expect(snapshotDoc.count).toBe(snapshotDoc.locations.length);
    expect(snapshotDoc.count).toBeGreaterThanOrEqual(1000);
  });
});
