import { describe, expect, it } from "vitest";
import { distanceKm, filterByPostal, sortByDistance } from "./service";
import type { ReturnPoint } from "./types";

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
