export interface ReturnPoint {
  id: string;
  name: string;
  address: string;
  postalCode: string;
  latitude: number;
  longitude: number;
  /** e.g. "08:00–22:00" */
  operatingHours: string;
  /** Machine type: "RVM" (reverse vending machine) or "Collection Point" */
  type: "rvm" | "collection_point";
  /** Whether the machine is currently operational */
  isOperational: boolean;
  /** 0–100 capacity remaining, null if unknown */
  capacityPercent: number | null;
  /** Raw status from the snapshot: RUNNING, FULL, ERROR, OFFLINE, MAINTENANCE, UNKNOWN */
  status?: string;
}

export interface ReturnPointsCache {
  /**
   * The bundled snapshot's `scrapedAt` timestamp (ISO 8601), or null when the
   * snapshot could not be loaded. This is the date the data was captured — it
   * is never "now", because the app makes no live return-point requests.
   */
  lastSynced: string | null;
  /** Alias of `lastSynced`: the moment the bundled snapshot was captured. */
  dataAsOf: string | null;
  points: ReturnPoint[];
  /** Where this copy came from: the bundled snapshot, or nothing (load failed) */
  source: ReturnPointsSource;
  /** True whenever the data is a bundled snapshot that may lag machine status */
  stale: boolean;
}

export type ReturnPointsSource = "snapshot" | "unavailable";

export interface GeoPosition {
  latitude: number;
  longitude: number;
}
