import { create } from "zustand";
import type { EligibilityResult } from "./lib/eligibility/types";
import type { EligibilityDatabase } from "./lib/eligibility/types";
import type { GeoPosition, ReturnPoint, ReturnPointsCache } from "./lib/return-points/types";
import type { ClassificationResult } from "./lib/classifier/types";
import type { DepositMarkDetection } from "./lib/deposit-mark/types";
import { checkEligibility, getSeedDatabase } from "./lib/eligibility/matcher";
import { installImportedRegistry, syncEligibilityRegistry, type RegistryStatus } from "./lib/eligibility/sync";
import { parseRegistryFile, type RegistryImportOutcome } from "./lib/eligibility/import";
import { normaliseBarcode } from "./lib/barcode/gtin";
import { loadReturnPoints, sortByDistance, filterByPostal } from "./lib/return-points/service";
import { addScanRecord } from "./lib/storage/local";

interface AppState {
  // Eligibility registry
  eligibilityDb: EligibilityDatabase;
  registryStatus: RegistryStatus | null;
  registrySyncing: boolean;
  dbReady: boolean;

  // Last scan result
  lastScan: { barcode: string; result: EligibilityResult } | null;

  // Last classification result
  lastClassification: ClassificationResult | null;

  // Last deposit mark detection
  lastDepositMark: DepositMarkDetection | null;

  // Return points
  returnPointsCache: ReturnPointsCache | null;
  userPosition: GeoPosition | null;
  manualPostal: string | null;
  nearbyPoints: (ReturnPoint & { distanceKm?: number })[];

  // Actions
  initDb: () => Promise<void>;
  refreshRegistry: () => Promise<RegistryStatus | null>;
  /**
   * Load a product registry the user picked from a file (Settings → Load
   * product registry). Refuses untrustworthy files and leaves the current
   * registry untouched; on success the imported registry answers scans at once
   * and is persisted for later launches.
   */
  importRegistryFile: (text: string) => Promise<RegistryImportOutcome>;
  /**
   * Put the in-memory registry back to the bundled empty seed after the user
   * deletes all local data (Settings → Delete Local Data). IndexedDB is empty
   * at that point, so the store must agree: seed registry, no status, not
   * ready, and no verdicts from the deleted registry left on screen.
   */
  resetEligibility: () => void;
  scanBarcode: (barcode: string) => Promise<EligibilityResult>;
  classifyContainer: (result: ClassificationResult) => void;
  setDepositMarkResult: (result: DepositMarkDetection) => void;
  fetchReturnPoints: () => Promise<void>;
  setUserPosition: (pos: GeoPosition) => void;
  searchByPostal: (postal: string) => void;
  clearLastScan: () => void;
  clearLastClassification: () => void;
  clearLastDepositMark: () => void;
}

/** In-flight lookups keyed by GTIN so a burst of scan events does one check. */
const inFlightLookups = new Map<string, Promise<EligibilityResult>>();
let lastHistoryKey: { key: string; at: number } | null = null;
/**
 * Bumped by resetEligibility(). Anything that started before a delete (a scan
 * lookup, a sync) captures the epoch and drops its write when it no longer
 * matches, so deleted registry data cannot come back into the store.
 */
let registryEpoch = 0;

export const useAppStore = create<AppState>((set, get) => ({
  eligibilityDb: getSeedDatabase(),
  registryStatus: null,
  registrySyncing: false,
  dbReady: false,
  lastScan: null,
  lastClassification: null,
  lastDepositMark: null,
  returnPointsCache: null,
  userPosition: null,
  manualPostal: null,
  nearbyPoints: [],

  initDb: async () => {
    const epoch = registryEpoch;
    set({ registrySyncing: true });
    try {
      const { db, status } = await syncEligibilityRegistry();
      if (epoch !== registryEpoch) return; // deleted while the sync was in flight
      set({ eligibilityDb: db, registryStatus: status, dbReady: true });
    } catch {
      // syncEligibilityRegistry never throws, but stay defensive: the seed
      // registry keeps the app usable with honest "uncertain" verdicts.
      if (epoch !== registryEpoch) return;
      set({ eligibilityDb: getSeedDatabase(), dbReady: true });
    } finally {
      set({ registrySyncing: false });
    }
  },

  refreshRegistry: async () => {
    const epoch = registryEpoch;
    set({ registrySyncing: true });
    try {
      const { db, status } = await syncEligibilityRegistry({ force: true });
      if (epoch !== registryEpoch) return null; // deleted while the sync was in flight
      set({ eligibilityDb: db, registryStatus: status, dbReady: true });
      return status;
    } catch {
      return get().registryStatus;
    } finally {
      set({ registrySyncing: false });
    }
  },

  importRegistryFile: async (text: string) => {
    const outcome = parseRegistryFile(text);
    if (!outcome.ok) return outcome;
    try {
      // Persist first: if storage rejects the write the previous registry stays
      // active in memory too, so "nothing changed" holds on both sides.
      const { db, status } = await installImportedRegistry(outcome.db);
      set({ eligibilityDb: db, registryStatus: status, dbReady: true });
      return { ...outcome, db };
    } catch (err) {
      const detail = err instanceof Error ? err.message : undefined;
      return {
        ok: false,
        code: "persist_failed",
        message: "The registry could not be saved on this device, so the previous registry is still active.",
        ...(detail ? { detail } : {}),
      };
    }
  },

  resetEligibility: () => {
    // Invalidate everything that started against the registry being deleted.
    registryEpoch += 1;
    inFlightLookups.clear();
    lastHistoryKey = null; // scan history was just wiped; don't suppress the next scan as a duplicate
    set({
      eligibilityDb: getSeedDatabase(),
      registryStatus: null,
      dbReady: false,
      lastScan: null,
    });
  },

  scanBarcode: async (barcode: string) => {
    const { eligibilityDb } = get();
    const epoch = registryEpoch;
    const norm = normaliseBarcode(barcode);
    const key = norm.ok && norm.gtin14 ? norm.gtin14 : barcode;

    // One eligibility lookup per scan: share an in-flight check for the same GTIN.
    const pending = inFlightLookups.get(key);
    if (pending) return pending;

    const lookup = (async () => {
      const result = checkEligibility(barcode, eligibilityDb);
      // A delete that landed while this lookup was in flight voids it: the
      // verdict came from a registry that no longer exists, so it must not
      // repopulate lastScan or write scan history afterwards.
      if (epoch !== registryEpoch) return result;
      set({ lastScan: { barcode: norm.ok ? norm.digits : barcode, result } });

      // Don't duplicate scan history when the same barcode is re-read within 10 s
      // (live scanning can re-emit a detection).
      const now = Date.now();
      const duplicate = lastHistoryKey?.key === key && now - lastHistoryKey.at < 10_000;
      if (!duplicate) {
        lastHistoryKey = { key, at: now };
        try {
          await addScanRecord({
            barcode: norm.ok ? norm.digits : barcode,
            verdict: result.verdict,
            productName: result.entry?.productName,
            scannedAt: new Date(now).toISOString(),
          });
        } catch {
          // History is best-effort; a storage failure must not affect the verdict.
        }
      }
      return result;
    })();

    inFlightLookups.set(key, lookup);
    try {
      return await lookup;
    } finally {
      // A reset clears the map; only remove this lookup if it is still ours so
      // a fresh post-delete lookup for the same GTIN is not evicted.
      if (inFlightLookups.get(key) === lookup) inFlightLookups.delete(key);
    }
  },

  fetchReturnPoints: async () => {
    const cache = await loadReturnPoints();
    set({ returnPointsCache: cache });
    const { userPosition } = get();
    if (userPosition) {
      set({ nearbyPoints: sortByDistance(cache.points, userPosition) });
    } else {
      // Show all points even without user location
      set({ nearbyPoints: cache.points });
    }
  },

  setUserPosition: (pos) => {
    set({ userPosition: pos, manualPostal: null });
    const { returnPointsCache } = get();
    if (returnPointsCache) {
      set({ nearbyPoints: sortByDistance(returnPointsCache.points, pos) });
    }
  },

  searchByPostal: (postal) => {
    set({ manualPostal: postal, userPosition: null });
    const { returnPointsCache } = get();
    if (returnPointsCache) {
      set({ nearbyPoints: filterByPostal(returnPointsCache.points, postal) });
    }
  },

  classifyContainer: (result: ClassificationResult) => {
    set({ lastClassification: result });
  },

  setDepositMarkResult: (result: DepositMarkDetection) => {
    set({ lastDepositMark: result });
  },

  clearLastScan: () => set({ lastScan: null }),
  clearLastClassification: () => set({ lastClassification: null }),
  clearLastDepositMark: () => set({ lastDepositMark: null }),
}));
