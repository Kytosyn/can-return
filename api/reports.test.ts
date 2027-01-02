import { describe, expect, it, vi } from "vitest";
import { BlobPreconditionFailedError, BlobServiceRateLimited } from "@vercel/blob";
import reportsHandler, {
  appendReport,
  BLOB_ACCESS,
  blobStore,
  createHandler,
  jitterForAttempt,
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

  constructor(private base = 0) {}

  /** Current virtual epoch milliseconds — injectable as appendReport's `now`. */
  now(): number {
    return this.base + this.t;
  }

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

type JitterMode = "flat" | "exp";

interface Scenario {
  key: string;
  name: string;
  enforceIfMatch: boolean;
  maxAttempts: number;
  jitter: JitterMode;
}

/**
 * `flat` is the old production jitter (10–40 ms), kept for the evidence table.
 * `exp` is the production rule (jitterForAttempt): capped exponential full
 * jitter, 0..min(20 * 2^(attempt-1), 500) ms before attempt k, driven by the
 * seeded PRNG.
 */
function makeJitter(mode: JitterMode, rand: () => number): (attempt: number) => number {
  if (mode === "flat") return () => 10 + Math.floor(rand() * 30);
  return (attempt) => jitterForAttempt(attempt, rand);
}

/** Run N concurrent submissions and count how many report ids are missing at the end. */
async function runConcurrent(scenario: Scenario, count: number, seed: number) {
  const base = Date.now();
  const clock = new VirtualClock(base);
  const rand = makePrng(seed);
  const blob = simulatedBlob(clock, rand, scenario.enforceIfMatch);

  const submissions = Array.from({ length: count }, (_, i) => report(`r${String(i + 1).padStart(2, "0")}`));
  const runs = submissions.map((r) =>
    appendReport(blob.store, r, {
      maxAttempts: scenario.maxAttempts,
      jitterMs: makeJitter(scenario.jitter, rand),
      sleep: (ms) => clock.delay(ms),
      // Same virtual clock, so the production 8 s wall-clock deadline is
      // exercised too: the simulated 20-writer burst must finish inside it.
      now: () => clock.now(),
    }),
  );

  const results = await driveAll(clock, runs);
  const stored = new Set(blob.storedIds());
  const lost = submissions.filter((r) => !stored.has(r.id)).map((r) => r.id);
  const verified = results.filter((r) => r.verified).length;
  const elapsedMs = clock.now() - base;
  return { lost, verified, elapsedMs };
}

describe("/api/reports concurrency simulation (20 simultaneous submissions)", () => {
  // The numbers printed here are the before/after evidence. The "before"
  // number records the old broken behaviour; it is not asserted as correct.
  it("prints lost-report counts: before vs flat jitter vs production capped exponential full jitter", async () => {
    const flatAttempts = [3, 6, 8, 10, 12, 16, 20];
    const expAttempts = [6, 8, 10, 12];
    const scenarios: Scenario[] = [
      { key: "before", name: "BEFORE   last-write-wins put, no retry (old code)", enforceIfMatch: false, maxAttempts: 1, jitter: "flat" },
      { key: "retry-only-3", name: "verify-and-retry, 3 attempts, store without ETag (flat)", enforceIfMatch: false, maxAttempts: 3, jitter: "flat" },
      ...flatAttempts.map((n): Scenario => ({
        key: `flat-${n}`,
        name: `ETag ifMatch + ${String(n).padStart(2, " ")} attempts, flat jitter (10–40 ms)`,
        enforceIfMatch: true,
        maxAttempts: n,
        jitter: "flat",
      })),
      ...expAttempts.map((n): Scenario => ({
        key: `exp-${n}`,
        name: `ETag ifMatch + ${String(n).padStart(2, " ")} attempts, capped exponential full jitter`,
        enforceIfMatch: true,
        maxAttempts: n,
        jitter: "exp",
      })),
    ];

    const seeds = [1, 2, 3, 4, 5, 42, 99, 123, 777, 2027];
    const summaries: Array<{ key: string; name: string; perSeed: number[]; mean: number; elapsedMs: number }> = [];

    console.log("\n20 concurrent POST /api/reports submissions (simulated Vercel Blob, 10 seeds, 8 s deadline):");
    for (const scenario of scenarios) {
      const perSeed: number[] = [];
      let elapsedMs = 0;
      for (const seed of seeds) {
        const run = await runConcurrent(scenario, 20, seed);
        perSeed.push(run.lost.length);
        elapsedMs = Math.max(elapsedMs, run.elapsedMs);
      }
      const mean = perSeed.reduce((a, b) => a + b, 0) / perSeed.length;
      summaries.push({ key: scenario.key, name: scenario.name, perSeed, mean, elapsedMs });
      console.log(
        `  ${scenario.name}\n    lost per seed: [${perSeed.join(", ")}]  mean ${mean.toFixed(1)} / 20  (worst virtual elapsed ${elapsedMs} ms)`,
      );
    }

    const summary = (key: string) => {
      const found = summaries.find((s) => s.key === key);
      if (!found) throw new Error(`missing scenario ${key}`);
      return found;
    };
    const before = summary("before");
    const verifyOnly = summary("retry-only-3");
    const flat3 = summary("flat-3");
    const flat12 = summary("flat-12");
    const flat20 = summary("flat-20");
    const exp6 = summary("exp-6");
    const exp12 = summary("exp-12");

    // Record the bug as the "before" number — never assert it is acceptable.
    expect(before.mean).toBeGreaterThan(0);
    expect(verifyOnly.mean).toBeLessThan(before.mean);
    expect(flat3.mean).toBeLessThan(before.mean);
    // The 3-attempt cap still loses reports; extending the budget with flat
    // jitter helps (12 → 2.4 / 20) but does not converge.
    expect(flat12.mean).toBeLessThan(flat3.mean);

    // Decided design (Option A): 12 attempts + capped exponential full jitter
    // loses nothing at 20 simultaneous writers, on every seed.
    expect(exp6.mean).toBeGreaterThan(0);
    expect(exp12.mean).toBe(0);
    expect(exp12.perSeed.every((n) => n === 0)).toBe(true);
    // 20 attempts with flat jitter is the old evidence baseline for convergence.
    expect(flat20.mean).toBe(0);

    console.log(
      `\nBEFORE  lost reports (mean of 10 seeds, 20 concurrent): ${before.mean.toFixed(1)} / 20` +
        `\nverify-and-retry only (3 attempts): ${verifyOnly.mean.toFixed(1)} / 20` +
        `\nflat jitter, ETag ifMatch: 3→${flat3.mean.toFixed(1)}, 6→${summary("flat-6").mean.toFixed(1)}, 8→${summary("flat-8").mean.toFixed(1)}, 10→${summary("flat-10").mean.toFixed(1)}, 12→${flat12.mean.toFixed(1)}, 16→${summary("flat-16").mean.toFixed(1)}, 20→${flat20.mean.toFixed(1)}` +
        `\nexp full jitter, ETag ifMatch: 6→${exp6.mean.toFixed(1)}, 8→${summary("exp-8").mean.toFixed(1)}, 10→${summary("exp-10").mean.toFixed(1)}, 12→${exp12.mean.toFixed(1)}` +
        `\nworst virtual elapsed at 12 attempts (exp): ${exp12.elapsedMs} ms (deadline 8000 ms)`,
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

  it("exhausts the attempt budget (12) and returns verified: false — never claims a write landed", async () => {
    const { store } = memoryStore([report("old-1")]);
    let putCalls = 0;
    const alwaysConflicts: ReportStore = {
      head: (path) => store.head(path),
      get: (path, options) => store.get(path, options),
      async put() {
        putCalls += 1;
        throw new BlobPreconditionFailedError();
      },
    };
    const attemptsSeen: number[] = [];

    const result = await appendReport(alwaysConflicts, report("new-1"), {
      jitterMs: (attempt) => {
        attemptsSeen.push(attempt);
        return 0;
      },
      sleep: async () => {},
    });

    expect(result.verified).toBe(false);
    expect(result.attempts).toBe(12);
    expect(putCalls).toBe(12);
    // jitterMs receives the attempt about to be made: 2..12 (2 = first retry).
    expect(attemptsSeen).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it("stops at the wall-clock deadline and returns verified: false", async () => {
    const { store } = memoryStore([report("old-1")]);
    let putCalls = 0;
    const alwaysConflicts: ReportStore = {
      head: (path) => store.head(path),
      get: (path, options) => store.get(path, options),
      async put() {
        putCalls += 1;
        throw new BlobPreconditionFailedError();
      },
    };
    let t = 0;
    const sleeps: number[] = [];

    const result = await appendReport(alwaysConflicts, report("new-1"), {
      deadlineMs: 8000,
      jitterMs: () => 4000,
      sleep: async (ms) => {
        sleeps.push(ms);
        t += ms;
      },
      now: () => t,
    });

    // attempt 1 at t=0 → retry; attempt 2 at t=4000 → retry; attempt 3 at
    // t=8000 → the deadline has passed, so no fourth put is started.
    expect(result.verified).toBe(false);
    expect(result.attempts).toBe(3);
    expect(putCalls).toBe(3);
    expect(sleeps).toEqual([4000, 4000]);
  });

  it("treats a Blob API 429 as retryable within the budget and waits at least retryAfter", async () => {
    const { store, reports: stored } = memoryStore([report("old-1")]);
    let putCalls = 0;
    const sleeps: number[] = [];
    const rateLimited: ReportStore = {
      head: (path) => store.head(path),
      get: (path, options) => store.get(path, options),
      async put(path, body, options) {
        putCalls += 1;
        if (putCalls === 1) throw new BlobServiceRateLimited(1);
        return store.put(path, body, options);
      },
    };

    const result = await appendReport(rateLimited, report("new-1"), {
      maxAttempts: 3,
      jitterMs: () => 5,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      now: () => 0,
    });

    expect(result.verified).toBe(true);
    expect(result.attempts).toBe(2);
    expect(putCalls).toBe(2);
    // The 1 s retryAfter the API asked for wins over the 5 ms jitter.
    expect(sleeps).toEqual([1000]);
    expect(ids(stored())).toContain("new-1");
  });
});

// ---------------------------------------------------------------------------
// Capped exponential full jitter
// ---------------------------------------------------------------------------

describe("capped exponential full jitter", () => {
  const cap = (attempt: number) => Math.min(20 * 2 ** (attempt - 1), 500);

  it("stays within [0, min(20 * 2^(attempt-1), 500)] ms at every attempt", () => {
    for (let attempt = 1; attempt <= 12; attempt++) {
      expect(jitterForAttempt(attempt, () => 0)).toBe(0);
      expect(jitterForAttempt(attempt, () => 0.5)).toBeCloseTo(cap(attempt) * 0.5, 10);
      expect(jitterForAttempt(attempt, () => 1)).toBe(cap(attempt));
      for (let i = 0; i < 25; i++) {
        const v = jitterForAttempt(attempt);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(cap(attempt));
      }
    }
  });

  it("grows with the attempt number and caps at 500 ms", () => {
    const windows = Array.from({ length: 10 }, (_, i) => jitterForAttempt(i + 1, () => 1));
    // 20, 40, 80, 160, 320, then capped at 500 ms.
    expect(windows).toEqual([20, 40, 80, 160, 320, 500, 500, 500, 500, 500]);
    for (let i = 1; i < windows.length; i++) {
      expect(windows[i]).toBeGreaterThanOrEqual(windows[i - 1]);
    }
    // The first retry (attempt 2) has a wider window than the old flat 10–40 ms
    // midpoint, and the window keeps growing after it.
    expect(jitterForAttempt(2, () => 1)).toBeGreaterThan(jitterForAttempt(1, () => 1));
    expect(jitterForAttempt(3, () => 1)).toBeGreaterThan(jitterForAttempt(2, () => 1));
  });
});

// ---------------------------------------------------------------------------
// Handler: 503 (never 201) when the write could not be verified
// ---------------------------------------------------------------------------

interface FakeResponse {
  statusCode: number;
  body: unknown;
  headers: Record<string, string>;
  setHeader(name: string, value: string): void;
  status(code: number): FakeResponse;
  json(payload: unknown): FakeResponse;
  end(): FakeResponse;
}

function fakeResponse(): FakeResponse {
  const res: FakeResponse = {
    statusCode: 0,
    body: undefined,
    headers: {},
    setHeader(name, value) {
      res.headers[name.toLowerCase()] = String(value);
    },
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(payload) {
      res.body = payload;
      return res;
    },
    end() {
      return res;
    },
  };
  return res;
}

let ipCounter = 0;

function postRequest(body: Record<string, unknown> = { rvmId: "rvm-001", issue: "full" }) {
  ipCounter += 1;
  const host = "can-return.vercel.app";
  return {
    method: "POST",
    headers: {
      host,
      origin: `https://${host}`,
      "x-forwarded-proto": "https",
      "x-forwarded-host": host,
      "x-forwarded-for": `198.51.100.${ipCounter}`,
    },
    body,
    socket: {},
  } as unknown as Parameters<typeof reportsHandler>[0];
}

function alwaysConflicting(store: ReportStore): ReportStore {
  return {
    head: (path) => store.head(path),
    get: (path, options) => store.get(path, options),
    async put() {
      throw new BlobPreconditionFailedError();
    },
  };
}

describe("/api/reports handler — an unverified write is never reported as shared", () => {
  it("answers 503 with Retry-After when the attempt budget is exhausted (no 201)", async () => {
    const { store } = memoryStore([report("old-1")]);
    const handler = createHandler({
      store: alwaysConflicting(store),
      appendOptions: { maxAttempts: 12, jitterMs: () => 0, sleep: async () => {}, now: () => 0 },
    });

    const res = fakeResponse();
    await handler(postRequest(), res as unknown as Parameters<typeof reportsHandler>[1]);

    expect(res.statusCode).toBe(503);
    expect(res.statusCode).not.toBe(201);
    expect(res.headers["retry-after"]).toBe("2");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(typeof (res.body as { error?: unknown }).error).toBe("string");
  });

  it("answers 503 with Retry-After when the wall-clock deadline is exceeded", async () => {
    const { store } = memoryStore([report("old-1")]);
    let t = 0;
    const handler = createHandler({
      store: alwaysConflicting(store),
      appendOptions: {
        deadlineMs: 8000,
        jitterMs: () => 4000,
        sleep: async (ms) => {
          t += ms;
        },
        now: () => t,
      },
    });

    const res = fakeResponse();
    await handler(postRequest(), res as unknown as Parameters<typeof reportsHandler>[1]);

    expect(res.statusCode).toBe(503);
    expect(res.headers["retry-after"]).toBe("2");
  });

  it("answers 201 only for a verified write", async () => {
    const { store, reports: stored } = memoryStore([report("old-1")]);
    const handler = createHandler({ store, appendOptions: { sleep: async () => {} } });

    const res = fakeResponse();
    await handler(
      postRequest({ rvmId: "rvm-002", issue: "broken" }),
      res as unknown as Parameters<typeof reportsHandler>[1],
    );

    expect(res.statusCode).toBe(201);
    const created = res.body as RvmReport;
    expect(created.rvmId).toBe("rvm-002");
    expect(created.issue).toBe("broken");
    expect(typeof created.id).toBe("string");
    expect(ids(stored())).toContain(created.id);
  });

  it("default export is wired to the production blob store and answers 201 when the post-put verify passes", async () => {
    let content = JSON.stringify([report("old-1")]);
    const headSpy = vi.spyOn(blobStore, "head").mockResolvedValue({ url: "mem://rvm-reports.json", etag: "e1" });
    const getSpy = vi.spyOn(blobStore, "get").mockImplementation(async () => ({
      ok: true,
      status: 200,
      text: async () => content,
    }));
    const putSpy = vi.spyOn(blobStore, "put").mockImplementation(async (_path, body) => {
      content = body;
      return { url: "mem://rvm-reports.json", etag: "e2" };
    });
    try {
      const res = fakeResponse();
      await reportsHandler(
        postRequest({ rvmId: "rvm-003", issue: "offline" }),
        res as unknown as Parameters<typeof reportsHandler>[1],
      );

      expect(res.statusCode).toBe(201);
      expect(putSpy).toHaveBeenCalledTimes(1);
      expect(headSpy).toHaveBeenCalled();
      // Initial read + post-put verify read.
      expect(getSpy).toHaveBeenCalledTimes(2);
      const created = res.body as RvmReport;
      expect(ids(JSON.parse(content) as RvmReport[])).toContain(created.id);
    } finally {
      headSpy.mockRestore();
      getSpy.mockRestore();
      putSpy.mockRestore();
    }
  });
});
