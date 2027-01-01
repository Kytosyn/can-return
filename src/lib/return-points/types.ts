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
  /** Raw status from API: RUNNING, FULL, ERROR, OFFLINE, MAINTENANCE */
  status?: string;
}

export interface ReturnPointsCache {
  /** ISO timestamp of the data, or null when no data could be loaded */
  lastSynced: string | null;
  points: ReturnPoint[];
  /** Where this copy came from: live API, on-device cache, bundled snapshot, or none */
  source?: ReturnPointsSource;
  /** True when the live upstream could not be reached — data may be stale */
  stale?: boolean;
}

export type ReturnPointsSource = "network" | "cache" | "snapshot" | "none";

export interface GeoPosition {
  latitude: number;
  longitude: number;
}
