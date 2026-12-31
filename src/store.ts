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

  // Last deposit mark detection (read by the mark → verdict card)
  lastDepositMark: DepositMarkDetection | null;

  // Explicit user confirmation that the container carries the 10c SG Return
  // Deposit Mark (the only way a detector hit can enter an eligibility verdict)
  markConfirmed: boolean;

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
  scanBarcode: (barcode: string) => Promise<EligibilityResult>;
  classifyContainer: (result: ClassificationResult) => void;
  setDepositMarkResult: (result: DepositMarkDetection) => void;
  confirmMark: () => void;
  clearMarkConfirmation: () => void;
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

export const useAppStore = create<AppState>((set, get) => ({
  eligibilityDb: getSeedDatabase(),
  registryStatus: null,
  registrySyncing: false,
  dbReady: false,
  lastScan: null,
  lastClassification: null,
  lastDepositMark: null,
  markConfirmed: false,
  returnPointsCache: null,
  userPosition: null,
  manualPostal: null,
  nearbyPoints: [],

  initDb: async () => {
    set({ registrySyncing: true });
    try {
      const { db, status } = await syncEligibilityRegistry();
      set({ eligibilityDb: db, registryStatus: status, dbReady: true });
    } catch {
      // syncEligibilityRegistry never throws, but stay defensive: the seed
      // registry keeps the app usable with honest "uncertain" verdicts.
      set({ eligibilityDb: getSeedDatabase(), dbReady: true });
    } finally {
      set({ registrySyncing: false });
    }
  },

  refreshRegistry: async () => {
    set({ registrySyncing: true });
    try {
      const { db, status } = await syncEligibilityRegistry({ force: true });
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

  scanBarcode: async (barcode: string) => {
    const { eligibilityDb } = get();
    const norm = normaliseBarcode(barcode);
    const key = norm.ok && norm.gtin14 ? norm.gtin14 : barcode;

    // One eligibility lookup per scan: share an in-flight check for the same GTIN.
    const pending = inFlightLookups.get(key);
    if (pending) return pending;

    const lookup = (async () => {
      const result = checkEligibility(barcode, eligibilityDb);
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
      inFlightLookups.delete(key);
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

  confirmMark: () => set({ markConfirmed: true }),
  clearMarkConfirmation: () => set({ markConfirmed: false }),

  clearLastScan: () => set({ lastScan: null }),
  clearLastClassification: () => set({ lastClassification: null }),
  clearLastDepositMark: () => set({ lastDepositMark: null }),
}));
