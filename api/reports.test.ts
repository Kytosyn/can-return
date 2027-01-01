import { describe, expect, it } from "vitest";
import { BlobPreconditionFailedError } from "@vercel/blob";
import {
  appendReport,
  BLOB_ACCESS,
  type BlobPutOptions,
  type BlobReadOptions,
  type ReportStore,
  type RvmReport,
} from "./reports";

function report(id: string, overrides: Partial<RvmReport> = {}): RvmReport {
  return {
    id,
    rvmId: "rvm-001",
    issue: "full",
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

function ids(reports: RvmReport[]): string[] {
  return reports.map((r) => r.id);
}

// ---------------------------------------------------------------------------
// Deterministic in-memory store for functional tests
// ---------------------------------------------------------------------------

function memoryStore(initial: RvmReport[] | null, options: { etag?: boolean } = {}) {
  const useEtag = options.etag !== false;
  const state = {
    content: initial ? JSON.stringify(initial) : null,
    etag: 1,
    puts: [] as BlobPutOptions[],
    reads: [] as BlobReadOptions[],
  };
  const store: ReportStore = {
    async head() {
      if (state.content === null) return null;
      return { url: "mem://rvm-reports.json", ...(useEtag ? { etag: `e${state.etag}` } : {}) };
    },
    async get(_path, readOptions) {
      state.reads.push(readOptions);
      const snapshot = state.content;
      if (snapshot === null) return null;
      return {
        ok: true,
        status: 200,
        text: async () => snapshot,
      };
    },
    async put(_path, body, putOptions) {
      state.puts.push(putOptions);
      state.content = body;
      state.etag += 1;
    },
  };
  return {
    store,
    state,
    reports: (): RvmReport[] => (state.content ? (JSON.parse(state.content) as RvmReport[]) : []),
  };
}

// ---------------------------------------------------------------------------
// Discrete-event simulation of Vercel Blob `put`
// ---------------------------------------------------------------------------

/** Virtual clock: delays resolve in deterministic (time, registration order). */
class VirtualClock {
  private t = 0;
  private seq = 0;
  private queue: Array<{ at: number; seq: number; fn: () => void }> = [];

  delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.queue.push({ at: this.t + ms, seq: this.seq++, fn: () => resolve() });
    });
  }

  step(): boolean {
    if (!this.queue.length) return false;
    this.queue.sort((a, b) => a.at - b.at || a.seq - b.seq);
    const next = this.queue.shift()!;
    this.t = next.at;
    next.fn();
    return true;
  }
}

/** Deterministic PRNG (LCG) so each scenario produces the same printed numbers. */
function makePrng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/** Drive promises whose timers are all on `clock` until everything settles. */
async function driveAll<T>(clock: VirtualClock, promises: Promise<T>[]): Promise<T[]> {
  const out: T[] = new Array(promises.length);
  let pending = promises.length;
  let firstError: unknown = null;
  promises.forEach((p, i) => {
    p.then((value) => {
      out[i] = value;
    }).catch((err) => {
      if (firstError === null) firstError = err;
    }).finally(() => {
      pending -= 1;
    });
  });

  let guard = 0;
  while (pending > 0) {
    if (!clock.step()) {
      // No timers due: let microtasks run; they will either schedule new timers
      // or settle a promise.
      await new Promise((resolve) => setImmediate(resolve));
      if (++guard > 100_000) throw new Error("simulation stalled");
    } else {
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  if (firstError !== null) throw firstError;
  return out;
}

/**
 * Fake Blob store, modelled on Vercel Blob with plausible latencies
 * (head/get 25–75 ms, put 60–160 ms). This is a simulation, not a
 * measurement of production.
 *
 * `enforceIfMatch: false` models the plain last-write-wins `put` the API used
 * to rely on: the whole JSON array is overwritten and the last writer wins,
 * whatever arrived before. `enforceIfMatch: true` models @vercel/blob 2.9's
 * conditional write: a put whose `ifMatch` ETag is stale is rejected with
 * BlobPreconditionFailedError instead of clobbering the newer file.
 */
function simulatedBlob(clock: VirtualClock, rand: () => number, enforceIfMatch: boolean) {
  const state = { content: null as string | null, etag: 0 };
  const store: ReportStore = {
    async head() {
      await clock.delay(25 + Math.floor(rand() * 50));
      if (state.content === null) return null;
      return { url: "mem://rvm-reports.json", ...(enforceIfMatch ? { etag: `e${state.etag}` } : {}) };
    },
    async get() {
      await clock.delay(25 + Math.floor(rand() * 50));
      const snapshot = state.content;
      if (snapshot === null) return null;
      return {
        ok: true,
        status: 200,
        text: async () => snapshot,
      };
    },
    async put(_path, body, putOptions: BlobPutOptions) {
      await clock.delay(60 + Math.floor(rand() * 100));
      if (enforceIfMatch && putOptions.ifMatch && putOptions.ifMatch !== `e${state.etag}`) {
        throw new BlobPreconditionFailedError();
      }
      state.content = body;
      state.etag += 1;
    },
  };
  return {
    store,
    storedIds: (): string[] =>
      state.content ? (JSON.parse(state.content) as RvmReport[]).map((r) => r.id) : [],
  };
}

interface Scenario {
  name: string;
  enforceIfMatch: boolean;
  maxAttempts: number;
}

/** Run N concurrent submissions and count how many report ids are missing at the end. */
async function runConcurrent(scenario: Scenario, count: number, seed: number) {
  const clock = new VirtualClock();
  const rand = makePrng(seed);
  const blob = simulatedBlob(clock, rand, scenario.enforceIfMatch);

  const submissions = Array.from({ length: count }, (_, i) => report(`r${String(i + 1).padStart(2, "0")}`));
  const runs = submissions.map((r) =>
    appendReport(blob.store, r, {
      maxAttempts: scenario.maxAttempts,
      // Same shape of jitter as the production default (10–40 ms).
      jitterMs: () => 10 + Math.floor(rand() * 30),
      sleep: (ms) => clock.delay(ms),
    }),
  );

  const results = await driveAll(clock, runs);
  const stored = new Set(blob.storedIds());
  const lost = submissions.filter((r) => !stored.has(r.id)).map((r) => r.id);
  const verified = results.filter((r) => r.verified).length;
  return { lost, verified };
}

describe("/api/reports concurrency simulation (20 simultaneous submissions)", () => {
  // The numbers printed here are the before/after evidence. The "before"
  // number records the old broken behaviour; it is not asserted as correct.
  it("prints lost-report counts: before (no retry) vs verify-and-retry vs ETag ifMatch", async () => {
    const scenarios: Scenario[] = [
      { name: "BEFORE  last-write-wins put, no retry (old code)", enforceIfMatch: false, maxAttempts: 1 },
      { name: "AFTER   verify-and-retry, 3 attempts (store without ETag)", enforceIfMatch: false, maxAttempts: 3 },
      { name: "AFTER   ETag ifMatch + verify-and-retry, 3 attempts", enforceIfMatch: true, maxAttempts: 3 },
      { name: "EVIDENCE ETag ifMatch + 20 attempts (over the 3-attempt cap)", enforceIfMatch: true, maxAttempts: 20 },
    ];

    const seeds = [1, 2, 3, 4, 5, 42, 99, 123, 777, 2027];
    const summaries: Array<{ name: string; perSeed: number[]; mean: number }> = [];

    console.log("\n20 concurrent POST /api/reports submissions (simulated Vercel Blob, 10 seeds):");
    for (const scenario of scenarios) {
      const perSeed: number[] = [];
      for (const seed of seeds) {
        const { lost } = await runConcurrent(scenario, 20, seed);
        perSeed.push(lost.length);
      }
      const mean = perSeed.reduce((a, b) => a + b, 0) / perSeed.length;
      summaries.push({ name: scenario.name, perSeed, mean });
      console.log(
        `  ${scenario.name}\n    lost reports per seed: [${perSeed.join(", ")}]  mean ${mean.toFixed(1)} / 20`,
      );
    }

    const [before, verifyOnly, conditional3, conditional20] = summaries;

    // Record the bug as the "before" number — never assert it is acceptable.
    expect(before.mean).toBeGreaterThan(0);
    // The retry loop helps, but under a 20-way simultaneous burst the 3-attempt
    // cap still leaves reports lost on a single Blob file (see docs/API.md).
    expect(verifyOnly.mean).toBeLessThan(before.mean);
    expect(conditional3.mean).toBeLessThan(before.mean);
    // With a retry budget at least as large as the contention, conditional
    // writes converge: evidence for the open design decision card.
    expect(conditional20.mean).toBe(0);

    console.log(
      `\nBEFORE  lost reports (mean of 10 seeds, 20 concurrent): ${before.mean.toFixed(1)} / 20` +
        `\nAFTER   verify-and-retry only: ${verifyOnly.mean.toFixed(1)} / 20` +
        `\nAFTER   ETag ifMatch + verify-and-retry (3 attempts): ${conditional3.mean.toFixed(1)} / 20` +
        `\nEVIDENCE ETag ifMatch + 20 attempts: ${conditional20.mean.toFixed(1)} / 20`,
    );
  });

  it("keeps both reports when two submissions race (the two-families-at-once case)", async () => {
    for (const enforceIfMatch of [false, true]) {
      const clock = new VirtualClock();
      const rand = makePrng(7);
      const blob = simulatedBlob(clock, rand, enforceIfMatch);
      const submissions = [report("a"), report("b")];
      const runs = submissions.map((r) =>
        appendReport(blob.store, r, {
          maxAttempts: 3,
          jitterMs: () => 10 + Math.floor(rand() * 30),
          sleep: (ms) => clock.delay(ms),
        }),
      );
      await driveAll(clock, runs);
      const stored = new Set(blob.storedIds());
      expect(stored.has("a")).toBe(true);
      expect(stored.has("b")).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// Functional tests for appendReport
// ---------------------------------------------------------------------------

describe("appendReport", () => {
  it("adds the new report first, keeps existing reports, and sends ifMatch when an ETag exists", async () => {
    const board = [report("old-1"), report("old-2")];
    const { store, state, reports } = memoryStore(board);

    const result = await appendReport(store, report("new-1"));

    expect(result.verified).toBe(true);
    expect(result.attempts).toBe(1);
    expect(ids(reports())).toEqual(["new-1", "old-1", "old-2"]);
    expect(state.puts).toHaveLength(1);
    expect(state.puts[0].ifMatch).toBe("e1");
    expect(state.puts[0].addRandomSuffix).toBe(false);
    // Vercel Blob 2.9+ refuses to overwrite an existing pathname unless
    // allowOverwrite is set; the board is overwritten in place by design.
    expect(state.puts[0].allowOverwrite).toBe(true);
    // The Blob store is configured private: a public put fails with
    // "Cannot use public access on a private store", so every put must be private.
    expect(state.puts[0].access).toBe("private");
    expect(BLOB_ACCESS).toBe("private");
  });

  it("reads the blob with authenticated private access and no cache, never a public URL", async () => {
    const { store, state } = memoryStore([report("old-1")]);
    await appendReport(store, report("new-1"));
    // Initial read + post-put verify read, both private and cache-bypassing.
    expect(state.reads.length).toBe(2);
    for (const read of state.reads) {
      expect(read.access).toBe("private");
      expect(read.useCache).toBe(false);
    }
  });

  it("fails the write on a non-conditional put error instead of retrying unconditionally", async () => {
    const { store, state } = memoryStore([report("old-1")]);
    let putCalls = 0;
    const failing: ReportStore = {
      head: (path) => store.head(path),
      get: (path, options) => store.get(path, options),
      async put() {
        putCalls += 1;
        // The real production failure: public access against a private store.
        throw new Error("Vercel Blob: Cannot use public access on a private store. The store is configured with private access.");
      },
    };

    await expect(appendReport(failing, report("new-1"))).rejects.toThrow(/private store/i);
    // No blind unconditional retry: the error surfaces on the first failure.
    expect(putCalls).toBe(1);
    expect(state.puts).toHaveLength(0);
  });

  it("falls back to an unconditional put only when conditional writes are unsupported", async () => {
    const { store, state } = memoryStore([report("old-1")]);
    let putCalls = 0;
    const conditionalUnsupported: ReportStore = {
      head: (path) => store.head(path),
      get: (path, options) => store.get(path, options),
      async put(path, body, options) {
        putCalls += 1;
        if (putCalls === 1) {
          throw new Error("Vercel Blob: if-match header not supported by this endpoint");
        }
        return store.put(path, body, options);
      },
    };

    const result = await appendReport(conditionalUnsupported, report("new-1"));
    expect(result.verified).toBe(true);
    expect(putCalls).toBe(2);
    // First attempt was conditional, the fallback was not.
    expect(state.puts).toHaveLength(1);
    expect(state.puts[0].ifMatch).toBeUndefined();
    expect(state.puts[0].access).toBe("private");
  });

  it("omits ifMatch when the store does not expose an ETag", async () => {
    const { store, state } = memoryStore([report("old-1")], { etag: false });
    await appendReport(store, report("new-1"));
    expect(state.puts[0].ifMatch).toBeUndefined();
  });

  it("merges back reports that a concurrent writer overwrote, then retries", async () => {
    // Scripted store: the first put lands, then someone else overwrites the
    // file before our verify read (our new report vanished, old-1 survived).
    let content = JSON.stringify([report("old-1")]);
    let etag = 1;
    const puts: BlobPutOptions[] = [];
    const store: ReportStore = {
      async head() {
        return { url: "mem://rvm-reports.json", etag: `e${etag}` };
      },
      async get() {
        const snapshot = content;
        return { ok: true, status: 200, text: async () => snapshot };
      },
      async put(_path, body, options) {
        puts.push(options);
        content = body;
        etag += 1;
        if (puts.length === 1) {
          // A winning concurrent writer replaces our write with its own view.
          content = JSON.stringify([report("other-writer"), report("old-1")]);
          etag += 1;
        }
      },
    };

    const result = await appendReport(store, report("new-1"), {
      maxAttempts: 3,
      jitterMs: () => 0,
      sleep: async () => {},
    });

    expect(result.verified).toBe(true);
    expect(result.attempts).toBe(2);
    expect(puts).toHaveLength(2);
    const finalIds = ids(JSON.parse(content) as RvmReport[]);
    expect(finalIds).toHaveLength(3);
    expect(finalIds).toContain("new-1");
    expect(finalIds).toContain("old-1");
    expect(finalIds).toContain("other-writer");
    // The retry re-read the file before writing and used its current ETag.
    expect(puts[1].ifMatch).toBe(`e${etag - 1}`);
  });

  it("retries on a precondition failure instead of failing the request", async () => {
    let content = JSON.stringify([report("old-1")]);
    let etag = 1;
    let staleAttempts = 0;
    let retries = 0;
    const store: ReportStore = {
      async head() {
        return { url: "mem://rvm-reports.json", etag: `e${etag}` };
      },
      async get() {
        const snapshot = content;
        return { ok: true, status: 200, text: async () => snapshot };
      },
      async put(_path, body, options) {
        if (staleAttempts === 0) {
          staleAttempts += 1;
          // Someone else advances the blob after our read but before our put.
          content = JSON.stringify([report("racer"), report("old-1")]);
          etag += 1;
          throw new BlobPreconditionFailedError();
        }
        retries += 1;
        expect(options.ifMatch).toBe(`e${etag}`);
        content = body;
        etag += 1;
      },
    };

    const result = await appendReport(store, report("new-1"), {
      maxAttempts: 3,
      jitterMs: () => 0,
      sleep: async () => {},
    });

    expect(result.verified).toBe(true);
    expect(result.attempts).toBe(2);
    expect(retries).toBe(1);
    const finalIds = ids(JSON.parse(content) as RvmReport[]);
    expect(finalIds).toHaveLength(3);
    expect(finalIds).toEqual(expect.arrayContaining(["new-1", "racer", "old-1"]));
  });

  it("does not overwrite the board when the blob exists but cannot be read", async () => {
    let putCalls = 0;
    const store: ReportStore = {
      async head() {
        return { url: "mem://rvm-reports.json", etag: "e1" };
      },
      async get() {
        return { ok: false, status: 503, text: async () => "[]" };
      },
      async put() {
        putCalls += 1;
      },
    };
    await expect(appendReport(store, report("new-1"))).rejects.toThrow(/read failed/i);
    expect(putCalls).toBe(0);
  });

  it("prunes reports older than 7 days and caps the board at 2000 reports", async () => {
    const now = Date.now();
    const old = report("expired", { createdAt: new Date(now - 8 * 24 * 60 * 60 * 1000).toISOString() });
    const fresh = Array.from({ length: 2000 }, (_, i) =>
      report(`r${i}`, { createdAt: new Date(now - i).toISOString() }),
    );
    const { store, reports } = memoryStore([old, ...fresh]);

    const result = await appendReport(store, report("new-1"));

    const final = reports();
    expect(final).toHaveLength(2000);
    expect(final[0].id).toBe("new-1");
    expect(final.some((r) => r.id === "expired")).toBe(false);
    // 2000 fresh + the new one = 2001 → the oldest fresh row is dropped.
    expect(final.some((r) => r.id === "r1999")).toBe(false);
    expect(final.some((r) => r.id === "r0")).toBe(true);
    expect(result.verified).toBe(true);
  });
});
