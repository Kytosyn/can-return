import { loadEligibilityDb, saveEligibilityDb } from "../storage/local";
import { getSeedDatabase, MIN_TRUSTED_REGISTRY_VERSION, SEED_REGISTRY_VERSION } from "./matcher";
import type { DepositMarkEntry, EligibilityDatabase, Material } from "./types";
import { gtinCheckDigitValid, looseCanonicalGtin } from "../barcode/gtin";

/** Replaceable registry path: swap the JSON file, bump `version`, no code change. */
export const REGISTRY_URL = "/bcrs-products.json";
const CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000; // re-check daily, like the return-point cache

export const MATERIALS = new Set<Material>([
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
]);

/** Registry authors write plastic variants several ways; normalise to one value. */
const MATERIAL_ALIASES: Record<string, Material> = {
  plastic_other: "other_plastic",
};

function normaliseMaterial(raw: unknown): Material | null {
  const cleaned = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  const canonical = MATERIAL_ALIASES[cleaned] ?? cleaned;
  return MATERIALS.has(canonical as Material) ? (canonical as Material) : null;
}

export interface RegistryStatus {
  /** True when at least one product entry is loaded (barcode lookups can confirm) */
  installed: boolean;
  entries: number;
  version: number;
  source: string;
  lastSynced: string | null;
  origin: "network" | "cache" | "seed" | "import";
  /** True when the last sync attempt failed and we served the cache or seed */
  offline: boolean;
  error?: string;
}

export interface RegistrySyncResult {
  db: EligibilityDatabase;
  status: RegistryStatus;
}

function statusOf(
  db: EligibilityDatabase,
  origin: RegistryStatus["origin"],
  offline: boolean,
  error?: string,
): RegistryStatus {
  return {
    installed: db.entries.length > 0,
    entries: db.entries.length,
    version: db.version,
    source: db.source,
    lastSynced: db.lastSynced,
    origin,
    offline,
    ...(error ? { error } : {}),
  };
}

function cleanEntry(raw: unknown): DepositMarkEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const digits = String(r.barcode ?? "").replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 14 || !gtinCheckDigitValid(digits)) return null;
  const material = normaliseMaterial(r.material);
  if (!material) return null;
  const volumeMl = Number(r.volumeMl);
  if (!Number.isFinite(volumeMl) || volumeMl <= 0) return null;
  if (typeof r.hasDepositMark !== "boolean") return null;
  const sourceUrl = cleanSourceUrl(r.sourceUrl);
  const checkedAt = cleanCheckedAt(r.checkedAt);
  return {
    barcode: digits,
    material,
    volumeMl,
    hasDepositMark: r.hasDepositMark,
    ...(typeof r.productName === "string" && r.productName ? { productName: r.productName } : {}),
    ...(typeof r.producer === "string" && r.producer ? { producer: r.producer } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
    ...(checkedAt ? { checkedAt } : {}),
  };
}

/** Provenance is optional, but when present it must be a real http(s) URL. */
function cleanSourceUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim();
  return /^https?:\/\/\S+$/i.test(value) ? value : undefined;
}

/** Date the row's source page was checked: ISO calendar date, YYYY-MM-DD. */
function cleanCheckedAt(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : undefined;
}

export interface RegistryInspection {
  /** Usable registry, or null when the document is not a valid registry at all. */
  db: EligibilityDatabase | null;
  /** Rows present in the document's `entries` array. */
  totalRows: number;
  /** Rows dropped because barcode, material, volume or deposit-mark were invalid. */
  invalidRows: number;
  /** Canonical GTINs listed more than once (only the first row was kept). */
  duplicateGtins: string[];
}

/**
 * Validate a registry document and report what was dropped on the way.
 *
 * Invalid rows are dropped rather than trusted; duplicates keep the first row.
 * `db` is null when the document isn't a usable registry at all (not an object,
 * version below the minimum, no `entries` array).
 */
export function inspectRegistry(raw: unknown, now: Date = new Date()): RegistryInspection {
  const unusable: RegistryInspection = { db: null, totalRows: 0, invalidRows: 0, duplicateGtins: [] };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return unusable;
  const r = raw as Record<string, unknown>;
  const version = Number(r.version);
  if (!Number.isInteger(version) || version < MIN_TRUSTED_REGISTRY_VERSION) return unusable;
  if (!Array.isArray(r.entries)) return unusable;

  const seen = new Set<string>();
  const duplicateGtins: string[] = [];
  const entries: DepositMarkEntry[] = [];
  let invalidRows = 0;
  for (const item of r.entries) {
    const entry = cleanEntry(item);
    if (!entry) {
      invalidRows += 1;
      continue;
    }
    const key = looseCanonicalGtin(entry.barcode);
    if (!key) {
      invalidRows += 1;
      continue;
    }
    if (seen.has(key)) {
      duplicateGtins.push(key); // drop duplicate GTINs
      continue;
    }
    seen.add(key);
    entries.push(entry);
  }

  return {
    db: {
      version,
      lastSynced: typeof r.lastSynced === "string" ? r.lastSynced : now.toISOString(),
      source: typeof r.source === "string" && r.source ? r.source : `registry v${version}`,
      ...(typeof r.notes === "string" && r.notes ? { notes: r.notes } : {}),
      entries,
    },
    totalRows: r.entries.length,
    invalidRows,
    duplicateGtins,
  };
}

/**
 * Validate a registry document. Invalid rows are dropped rather than trusted;
 * returns null when the document isn't a usable registry at all.
 */
export function validateRegistry(raw: unknown, now: Date = new Date()): EligibilityDatabase | null {
  return inspectRegistry(raw, now).db;
}

function trustedCached(raw: unknown): EligibilityDatabase | null {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Partial<EligibilityDatabase>;
  if (typeof candidate.version !== "number") return null;
  // Discard the old sample database (version 1, invented barcodes) and anything
  // that doesn't validate.
  if (candidate.version < MIN_TRUSTED_REGISTRY_VERSION) return null;
  return validateRegistry(raw);
}

async function fetchRegistry(): Promise<EligibilityDatabase | null> {
  const res = await fetch(REGISTRY_URL, { cache: "no-store" });
  if (!res.ok) throw new Error(`registry HTTP ${res.status}`);
  return validateRegistry(await res.json());
}

/**
 * Load the on-device eligibility registry.
 *
 * Order of preference:
 *   1. fresh IndexedDB cache (< 24 h) unless `force`
 *   2. `/bcrs-products.json` over HTTPS, when its version is >= the cached one
 *   3. stale IndexedDB cache (offline fallback)
 *   4. the bundled empty seed (no registry installed)
 *
 * Never throws: a failed sync returns the best local data with `offline: true`.
 */
export async function syncEligibilityRegistry(opts: { force?: boolean } = {}): Promise<RegistrySyncResult> {
  const force = opts.force === true;

  let cached: EligibilityDatabase | null = null;
  try {
    cached = trustedCached(await loadEligibilityDb());
  } catch {
    cached = null; // IndexedDB unavailable/corrupt → fall through
  }

  if (cached && !force) {
    const syncedAt = cached.lastSynced ? Date.parse(cached.lastSynced) : NaN;
    const age = Number.isFinite(syncedAt) ? Date.now() - syncedAt : Infinity;
    if (age < CACHE_MAX_AGE_MS) {
      return { db: cached, status: statusOf(cached, "cache", false) };
    }
  }

  try {
    const remote = await fetchRegistry();
    if (!remote) throw new Error("registry document invalid");
    if (remote.entries.length === 0) {
      // An empty registry is the bundled seed. It must never replace a registry
      // the user already has on this device (e.g. one loaded from a file in
      // Settings) — that would silently turn barcode confirmation off again.
      if (cached && cached.entries.length > 0) {
        return { db: cached, status: statusOf(cached, "cache", false) };
      }
      // Nothing to cache and nothing was ever synced, so `lastSynced` stays
      // null (Settings shows "never").
      const seed: EligibilityDatabase = { ...remote, lastSynced: null };
      return { db: seed, status: statusOf(seed, "seed", false) };
    }
    if (cached && remote.version < cached.version) {
      // Server has an older registry than the device — never downgrade.
      return { db: cached, status: statusOf(cached, "cache", false) };
    }
    const fresh: EligibilityDatabase = { ...remote, lastSynced: new Date().toISOString() };
    try {
      await saveEligibilityDb(fresh);
    } catch {
      // Persisting is best-effort; the in-memory registry is still valid.
    }
    return { db: fresh, status: statusOf(fresh, "network", false) };
  } catch (err) {
    const message = err instanceof Error ? err.message : "registry unreachable";
    if (cached) return { db: cached, status: statusOf(cached, "cache", true, message) };
    const seed = getSeedDatabase();
    return { db: seed, status: statusOf(seed, "seed", true, message) };
  }
}

/**
 * Install a registry the user loaded from a file (Settings → Load product
 * registry). Persists it to IndexedDB, so it survives reloads and is preferred
 * over the bundled empty seed, then returns it as the active registry.
 *
 * Throws when device storage rejects the write — callers must keep the previous
 * registry in that case.
 */
export async function installImportedRegistry(
  db: EligibilityDatabase,
  now: Date = new Date(),
): Promise<RegistrySyncResult> {
  const fresh: EligibilityDatabase = { ...db, lastSynced: db.lastSynced ?? now.toISOString() };
  await saveEligibilityDb(fresh);
  return { db: fresh, status: statusOf(fresh, "import", false) };
}

/** True when the database is the empty offline seed (no registry data at all). */
export function isSeedRegistry(db: EligibilityDatabase): boolean {
  return db.entries.length === 0 && db.version <= SEED_REGISTRY_VERSION;
}
