import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => {
  const state: { saved: unknown } = { saved: null };
  return {
    state,
    load: vi.fn(async () => state.saved),
    save: vi.fn(async (value: unknown) => {
      state.saved = value;
    }),
  };
});

vi.mock("../storage/local", () => ({
  loadEligibilityDb: storage.load,
  saveEligibilityDb: storage.save,
}));

import shipped from "../../../public/bcrs-products.json";
import { checkEligibility } from "./matcher";
import { inspectRegistry, syncEligibilityRegistry } from "./sync";
import type { DepositMarkEntry, EligibilityDatabase } from "./types";

const NOW = new Date("2027-01-01T12:00:00+08:00");

/** Build a valid EAN-13 from a 12-digit base (synthetic test-only GTINs). */
function ean13(base12: string): string {
  const sum = base12
    .split("")
    .map(Number)
    .reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 1 : 3), 0);
  return base12 + String((10 - (sum % 10)) % 10);
}

function shippedDb(): EligibilityDatabase {
  const inspection = inspectRegistry(shipped, NOW);
  if (!inspection.db) throw new Error("public/bcrs-products.json is not a usable registry");
  return inspection.db;
}

function hasEntry(db: EligibilityDatabase, barcode: string): boolean {
  return db.entries.some((e) => e.barcode === barcode);
}

describe("shipped starter registry (public/bcrs-products.json)", () => {
  it("is a valid, duplicate-free registry loaded from the bundled file", () => {
    const inspection = inspectRegistry(shipped, NOW);
    expect(inspection.db).not.toBeNull();
    expect(inspection.invalidRows).toBe(0);
    expect(inspection.duplicateGtins).toEqual([]);
    expect(inspection.totalRows).toBe(shipped.entries.length);

    const db = inspection.db!;
    expect(db.version).toBe(3);
    expect(db.entries.length).toBe(shipped.entries.length);
    expect(db.entries.length).toBeGreaterThanOrEqual(40);
    expect(db.source).toMatch(/FairPrice/i);
    expect(db.source).toMatch(/2027-01-01/);
    expect(db.notes).toMatch(/uncertain/i);
  });

  it("records a public source URL and checked date on every row", () => {
    const db = shippedDb();
    for (const entry of db.entries) {
      expect(entry.sourceUrl, entry.barcode).toMatch(/^https:\/\/www\.fairprice\.com\.sg\/product\/[a-z0-9-]+$/);
      expect(entry.checkedAt, entry.barcode).toBe("2027-01-01");
      expect(entry.sourceUrl, entry.barcode).not.toBe("");
      expect(entry.producer, entry.barcode).toBeTruthy();
      expect(entry.productName, entry.barcode).toBeTruthy();
    }
    // Every row points at its own product page, not a shared generic page.
    expect(new Set(db.entries.map((e) => e.sourceUrl)).size).toBe(db.entries.length);
    expect(new Set(db.entries.map((e) => e.barcode)).size).toBe(db.entries.length);
  });

  it("only claims covered materials, BCRS sizes and the deposit mark", () => {
    const db = shippedDb();
    for (const entry of db.entries) {
      expect(["pet", "other_plastic"], entry.barcode).toContain(entry.material);
      expect(entry.volumeMl, entry.barcode).toBeGreaterThanOrEqual(150);
      expect(entry.volumeMl, entry.barcode).toBeLessThanOrEqual(3000);
      expect(entry.hasDepositMark, entry.barcode).toBe(true);
    }
  });

  it("every shipped row confirms eligible", () => {
    const db = shippedDb();
    for (const entry of db.entries) {
      const result = checkEligibility(entry.barcode, db, NOW);
      expect(result.verdict, entry.barcode).toBe("eligible");
      expect(result.code, entry.barcode).toBe("eligible");
      expect(result.registryLoaded, entry.barcode).toBe(true);
      expect(result.reason, entry.barcode).toMatch(/10¢ deposit/);
      expect(result.entry?.productName, entry.barcode).toBe(entry.productName);
    }
  });

  it("matches the same GTIN printed as EAN-13 or GTIN-14", () => {
    const db = shippedDb();
    const first: DepositMarkEntry = db.entries[0];
    expect(first.barcode).toMatch(/^\d{13}$/);
    const asGtin14 = checkEligibility(`0${first.barcode}`, db, NOW);
    expect(asGtin14.verdict).toBe("eligible");
    expect(asGtin14.entry?.barcode).toBe(first.barcode);
  });

  it("returns uncertain (never not_eligible) for a barcode that is not on the list", () => {
    const db = shippedDb();
    const notListed = ean13("957501000046"); // synthetic test-only GTIN
    expect(hasEntry(db, notListed)).toBe(false);

    const result = checkEligibility(notListed, db, NOW);
    expect(result.verdict).toBe("uncertain");
    expect(result.code).toBe("not_in_registry");
    expect(result.registryLoaded).toBe(true);
    expect(result.entry).toBeUndefined();
    expect(result.reason).toMatch(/Deposit Mark/i);
  });

  it("keeps real BCRS products that were left out of the starter list uncertain", () => {
    // Real Singapore products that are BCRS-eligible in the scheme but were
    // deliberately omitted: a can (source names no metal) and two bottle
    // listings whose retailer page does not state the material.
    const omitted = ["8888017390077", "9551022471176", "8888200717186"];
    const db = shippedDb();
    for (const barcode of omitted) {
      expect(hasEntry(db, barcode), barcode).toBe(false);
      const result = checkEligibility(barcode, db, NOW);
      expect(result.verdict, barcode).toBe("uncertain");
      expect(result.code, barcode).toBe("not_in_registry");
      expect(result.reason, barcode).toMatch(/Deposit Mark/i);
    }
  });
});

describe("fresh install uses the starter registry without manual import", () => {
  beforeEach(() => {
    storage.state.saved = null;
    storage.load.mockClear();
    storage.save.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("syncs /bcrs-products.json on first load and confirms a listed barcode", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => shipped })),
    );

    const { db, status } = await syncEligibilityRegistry();

    expect(status.origin).toBe("network");
    expect(status.installed).toBe(true);
    expect(status.entries).toBe(shipped.entries.length);
    expect(status.version).toBe(3);
    expect(db.lastSynced).not.toBeNull();
    expect(storage.save).toHaveBeenCalledTimes(1);

    expect(checkEligibility("8888200716202", db, NOW).verdict).toBe("eligible");
    expect(checkEligibility(ean13("957501000046"), db, NOW).verdict).toBe("uncertain");
  });

  it("an offline cold start falls back to the empty seed and stays uncertain", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network unreachable");
      }),
    );

    const { db, status } = await syncEligibilityRegistry();

    expect(status.origin).toBe("seed");
    expect(status.offline).toBe(true);
    expect(db.entries).toEqual([]);
    expect(storage.save).not.toHaveBeenCalled();

    const result = checkEligibility("8888200716202", db, NOW);
    expect(result.verdict).toBe("uncertain");
    expect(result.code).toBe("no_registry");
  });
});
