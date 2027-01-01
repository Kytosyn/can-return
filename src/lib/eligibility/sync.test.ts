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

import { syncEligibilityRegistry, validateRegistry } from "./sync";
import { checkEligibility, getSeedDatabase } from "./matcher";

function ean13(base12: string): string {
  const sum = base12
    .split("")
    .map(Number)
    .reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 1 : 3), 0);
  return base12 + String((10 - (sum % 10)) % 10);
}

let seq = 0;
function row(material: unknown, extra: Record<string, unknown> = {}) {
  seq += 1;
  return {
    barcode: ean13(`957502${String(334500 + seq).padStart(6, "0")}`),
    material,
    volumeMl: 500,
    hasDepositMark: true,
    ...extra,
  };
}

describe("validateRegistry material schema", () => {
  it("accepts every plastic and metal value, plus excluded materials", () => {
    const materials = [
      "pet",
      "pp",
      "hdpe",
      "ldpe",
      "other_plastic",
      "aluminium",
      "steel",
      "glass",
      "carton",
      "pouch",
      "other",
    ];
    const doc = {
      version: 2,
      source: "test registry",
      entries: materials.map((m) => row(m)),
    };
    const db = validateRegistry(doc, new Date("2027-01-01T00:00:00+08:00"));
    expect(db).not.toBeNull();
    expect(db!.entries.map((e) => e.material)).toEqual(materials);
  });

  it("normalises plastic material spellings to one canonical value", () => {
    const doc = {
      version: 2,
      entries: [row("PP"), row("HDPE"), row("other-plastic"), row("plastic_other"), row(" other_plastic ")],
    };
    const db = validateRegistry(doc);
    expect(db!.entries.map((e) => e.material)).toEqual([
      "pp",
      "hdpe",
      "other_plastic",
      "other_plastic",
      "other_plastic",
    ]);
  });

  it("drops unknown material strings without losing valid rows", () => {
    const doc = {
      version: 2,
      entries: [row("pp"), row("wood"), row("pet"), row(""), row(undefined), row("hdpe")],
    };
    const db = validateRegistry(doc);
    expect(db!.entries.map((e) => e.material)).toEqual(["pp", "pet", "hdpe"]);
  });

  it("drops duplicate GTIN rows (any printed form) and keeps the first", () => {
    const first = row("pet", { barcode: "0036000291452" });
    const dupUpca = row("pp", { barcode: "036000291452" });
    const db = validateRegistry({ version: 2, entries: [first, dupUpca] });
    expect(db!.entries).toHaveLength(1);
    expect(db!.entries[0].material).toBe("pet");
  });

  it("keeps a valid sourceUrl and checkedAt, drops invalid provenance without losing the row", () => {
    const doc = {
      version: 2,
      entries: [
        row("pet", {
          sourceUrl: "https://www.fairprice.com.sg/product/example-500ml-12345678",
          checkedAt: "2027-01-01",
        }),
        row("pp", { sourceUrl: "javascript:alert(1)", checkedAt: "2027-02-30" }),
        row("hdpe", { sourceUrl: "not a url", checkedAt: "01/01/2027" }),
      ],
    };
    const db = validateRegistry(doc);

    expect(db!.entries).toHaveLength(3);
    expect(db!.entries[0].sourceUrl).toBe("https://www.fairprice.com.sg/product/example-500ml-12345678");
    expect(db!.entries[0].checkedAt).toBe("2027-01-01");
    for (const entry of db!.entries.slice(1)) {
      expect(entry.sourceUrl).toBeUndefined();
      expect(entry.checkedAt).toBeUndefined();
    }
  });
});

// --- syncEligibilityRegistry: cache / network / seed behaviour -------------

const hoursAgo = (h: number) => new Date(Date.now() - h * 60 * 60 * 1000).toISOString();

function cachedDb(version: number, entries: unknown[], lastSynced: string): ReturnType<typeof validateRegistry> & object {
  const db = validateRegistry({ version, source: "cached registry", lastSynced, entries });
  if (!db) throw new Error("test fixture did not validate");
  return db;
}

function stubRemote(doc: unknown, ok = true) {
  const fetchMock = vi.fn(async () => ({
    ok,
    status: ok ? 200 : 503,
    json: async () => doc,
  }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("syncEligibilityRegistry", () => {
  beforeEach(() => {
    storage.state.saved = null;
    storage.load.mockClear();
    storage.save.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("serves a fresh cached registry without going to the network", async () => {
    storage.state.saved = cachedDb(2, [row("pet")], hoursAgo(1));
    const fetchMock = stubRemote({ version: 3, entries: [row("pp")] });

    const { db, status } = await syncEligibilityRegistry();

    expect(db.version).toBe(2);
    expect(db.entries.map((e) => e.material)).toEqual(["pet"]);
    expect(status.origin).toBe("cache");
    expect(status.offline).toBe(false);
    expect(status.installed).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("replaces a stale device registry when the remote version is higher", async () => {
    const cached = cachedDb(2, [row("pet")], hoursAgo(48));
    storage.state.saved = cached;
    stubRemote({ version: 3, source: "test registry", entries: [row("pp"), row("hdpe")] });

    const { db, status } = await syncEligibilityRegistry();

    expect(db.version).toBe(3);
    expect(db.entries.map((e) => e.material)).toEqual(["pp", "hdpe"]);
    expect(status.origin).toBe("network");
    expect(status.offline).toBe(false);
    expect(db.lastSynced).not.toBe(cached.lastSynced);
    expect(Number.isFinite(Date.parse(db.lastSynced!))).toBe(true);
    expect(storage.save).toHaveBeenCalledTimes(1);
    expect((storage.state.saved as { version: number }).version).toBe(3);
  });

  it("never downgrades to an older remote registry version", async () => {
    storage.state.saved = cachedDb(3, [row("pet")], hoursAgo(48));
    stubRemote({ version: 2, entries: [row("pp")] });

    const { db, status } = await syncEligibilityRegistry();

    expect(db.version).toBe(3);
    expect(db.entries.map((e) => e.material)).toEqual(["pet"]);
    expect(status.origin).toBe("cache");
    expect(storage.save).not.toHaveBeenCalled();
  });

  it("refetches even a fresh cache when force is true", async () => {
    storage.state.saved = cachedDb(2, [row("pet")], hoursAgo(1));
    const fetchMock = stubRemote({ version: 3, entries: [row("hdpe")] });

    const { db, status } = await syncEligibilityRegistry({ force: true });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(db.version).toBe(3);
    expect(db.entries.map((e) => e.material)).toEqual(["hdpe"]);
    expect(status.origin).toBe("network");
  });

  it("an empty remote seed keeps lastSynced null and is not cached", async () => {
    stubRemote({ version: 2, source: "seed — no registry installed", entries: [] });

    const { db, status } = await syncEligibilityRegistry();

    expect(db.entries).toEqual([]);
    expect(db.lastSynced).toBeNull();
    expect(status.origin).toBe("seed");
    expect(status.installed).toBe(false);
    expect(status.entries).toBe(0);
    expect(status.lastSynced).toBeNull();
    expect(storage.save).not.toHaveBeenCalled();
  });

  it("an empty remote seed never replaces a registry already on the device", async () => {
    storage.state.saved = cachedDb(2, [row("pet")], hoursAgo(48));
    stubRemote({ version: 2, entries: [] });

    const { db, status } = await syncEligibilityRegistry();

    expect(db.entries.map((e) => e.material)).toEqual(["pet"]);
    expect(status.origin).toBe("cache");
    expect(status.installed).toBe(true);
    expect(storage.save).not.toHaveBeenCalled();
  });

  it("falls back to a stale cache offline and flags it stale + offline", async () => {
    storage.state.saved = cachedDb(2, [row("pp")], hoursAgo(48));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network unreachable");
      }),
    );

    const { db, status } = await syncEligibilityRegistry();

    expect(db.entries.map((e) => e.material)).toEqual(["pp"]);
    expect(status.origin).toBe("cache");
    expect(status.offline).toBe(true);
    expect(status.error).toContain("network unreachable");
  });

  it("falls back to the empty seed offline when nothing is cached", async () => {
    stubRemote({}, false); // HTTP 503

    const { db, status } = await syncEligibilityRegistry();

    expect(db.entries).toEqual([]);
    expect(db.lastSynced).toBeNull();
    expect(status.origin).toBe("seed");
    expect(status.offline).toBe(true);
    expect(status.error).toContain("503");
  });
});

// --- End-to-end regression: a registry document straight through the sync
// validator into checkEligibility (card t_06d5e071; earlier defect t_4c69faeb).
// BCRS covers all plastic (PET, PP, HDPE, LDPE, other plastics) and metal
// (aluminium, steel) containers of 150 ml-3 L; glass, cartons, pouches and
// unclassified "other" are excluded. Unknown rows/objects stay uncertain.
describe("validateRegistry -> checkEligibility regression matrix", () => {
  const NOW = new Date("2027-01-01T00:00:00+08:00");

  const rows = [
    { material: "pp", verdict: "eligible", code: "eligible" },
    { material: "hdpe", verdict: "eligible", code: "eligible" },
    { material: "pet", verdict: "eligible", code: "eligible" },
    { material: "aluminium", verdict: "eligible", code: "eligible" },
    { material: "steel", verdict: "eligible", code: "eligible" },
    { material: "glass", verdict: "not_eligible", code: "excluded_material" },
    { material: "carton", verdict: "not_eligible", code: "excluded_material" },
    { material: "pouch", verdict: "not_eligible", code: "excluded_material" },
    { material: "other", verdict: "not_eligible", code: "excluded_material" },
  ] as const;

  it("keeps every plastic, metal and excluded material and returns the right verdict", () => {
    const doc = {
      version: 2,
      source: "regression fixture",
      entries: [
        ...rows.map((r) => row(r.material)),
        // Unknown/bogus rows must be dropped without losing the valid ones.
        row("wood"),
        row(""),
        row("polypropylene"),
      ],
    };

    const db = validateRegistry(doc, NOW);
    expect(db).not.toBeNull();
    expect(db!.entries).toHaveLength(rows.length);
    expect(db!.entries.map((e) => e.material)).toEqual(rows.map((r) => r.material));

    for (let i = 0; i < rows.length; i++) {
      const result = checkEligibility(db!.entries[i].barcode, db!, NOW);
      expect(result.verdict, rows[i].material).toBe(rows[i].verdict);
      expect(result.code, rows[i].material).toBe(rows[i].code);
    }
  });

  it("an unknown barcode stays uncertain even with a loaded registry", () => {
    const db = validateRegistry({ version: 2, entries: [row("pp"), row("hdpe")] }, NOW)!;
    const result = checkEligibility(ean13("957502999999"), db, NOW);
    expect(result.verdict).toBe("uncertain");
    expect(result.code).toBe("not_in_registry");
  });

  it("the bundled empty seed keeps unknown items uncertain (never not_eligible)", () => {
    const seed = getSeedDatabase();
    for (const material of ["pp", "hdpe", "pet", "aluminium", "steel"]) {
      const result = checkEligibility(ean13("957502000001"), seed, NOW);
      expect(result.verdict, material).toBe("uncertain");
      expect(result.code, material).toBe("no_registry");
    }
    // A registry whose only rows are unknown materials is unusable → seed fallback.
    expect(validateRegistry({ version: 2, entries: [row("wood"), row("unobtainium")] }, NOW)!.entries).toEqual([]);
  });
});
