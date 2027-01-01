import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ data: new Map<string, unknown>() }));

vi.mock("idb-keyval", () => ({
  get: vi.fn(async (key: string) => store.data.get(key)),
  set: vi.fn(async (key: string, value: unknown) => {
    store.data.set(key, value);
  }),
  del: vi.fn(async (key: string) => {
    store.data.delete(key);
  }),
  keys: vi.fn(async () => [...store.data.keys()]),
}));

import {
  addScanRecord,
  clearAllData,
  clearScanHistory,
  getScanHistory,
  removeScanRecord,
  type ScanRecord,
} from "./local";

function record(i: number): ScanRecord {
  return {
    barcode: `88880012345${String(i).padStart(2, "0")}`,
    verdict: i % 2 === 0 ? "eligible" : "uncertain",
    productName: `Drink ${i}`,
    scannedAt: new Date(Date.UTC(2027, 0, 1, 0, 0, i)).toISOString(),
  };
}

beforeEach(() => {
  store.data.clear();
});

describe("scan history storage", () => {
  it("keeps the newest 50 scans, newest first", async () => {
    for (let i = 0; i < 55; i += 1) await addScanRecord(record(i));
    const history = await getScanHistory();
    expect(history).toHaveLength(50);
    expect(history[0]).toEqual(record(54));
    expect(history[49]).toEqual(record(5));
  });

  it("clears only bcrs:scan-history and stays cleared on read-back", async () => {
    store.data.set("bcrs:eligibility-db", { version: 2 });
    store.data.set("bcrs:report-upload-opt-in", true);
    await addScanRecord(record(1));
    await addScanRecord(record(2));

    await clearScanHistory();

    expect(await getScanHistory()).toEqual([]);
    expect(store.data.has("bcrs:scan-history")).toBe(false);
    // Everything else under bcrs: is left alone.
    expect(store.data.get("bcrs:eligibility-db")).toEqual({ version: 2 });
    expect(store.data.get("bcrs:report-upload-opt-in")).toBe(true);
  });

  it("removes a single entry by barcode + scan time and persists the rest", async () => {
    const first = record(1);
    const second = record(2);
    const sameBarcodeLater = { ...first, scannedAt: record(3).scannedAt };
    await addScanRecord(first);
    await addScanRecord(second);
    await addScanRecord(sameBarcodeLater);

    await removeScanRecord(first.barcode, first.scannedAt);

    const history = await getScanHistory();
    expect(history).toHaveLength(2);
    expect(history).toEqual([sameBarcodeLater, second]);
  });

  it("clearAllData still wipes scan history as well", async () => {
    await addScanRecord(record(1));
    await clearAllData();
    expect(await getScanHistory()).toEqual([]);
  });
});
