/**
 * Container materials a registry row can record.
 *
 * BCRS covers any plastic (PET, PP, HDPE, LDPE and other plastics) and any
 * metal (aluminium, steel). Glass, beverage cartons, pouches and unclassified
 * "other" packaging are excluded.
 */
export type Material =
  | "pet"
  | "pp"
  | "hdpe"
  | "ldpe"
  | "other_plastic"
  | "aluminium"
  | "steel"
  | "glass"
  | "carton"
  | "pouch"
  | "other";

export type EligibilityVerdict = "eligible" | "not_eligible" | "uncertain";

/**
 * Why a verdict came out the way it did. Stable machine-readable codes so
 * tests and the UI don't have to parse the human-readable reason.
 *
 * - eligible:                    confirmed registered product, covered material/size, Deposit Mark recorded
 * - excluded_material:           confirmed exclusion — glass/carton/pouch/other is not regulated (plastics and metals are)
 * - excluded_size:               confirmed exclusion — outside 150 ml–3 L
 * - registered_no_mark:          registered but no Deposit Mark on record (post-transition)
 * - registered_no_mark_transition: registered, transition period (mark not mandatory yet)
 * - not_in_registry:             a registry is installed, barcode not found → uncertain
 * - no_registry:                 no registry installed on this device → uncertain
 * - invalid_barcode:             not a valid GTIN (length or check digit)
 */
export type EligibilityCode =
  | "eligible"
  | "excluded_material"
  | "excluded_size"
  | "registered_no_mark"
  | "registered_no_mark_transition"
  | "not_in_registry"
  | "no_registry"
  | "invalid_barcode";

export interface DepositMarkEntry {
  /** EAN-13 / UPC-A / EAN-8 / GTIN-14 barcode (any printed form of the same GTIN matches) */
  barcode: string;
  /** Container material */
  material: Material;
  /** Volume in millilitres */
  volumeMl: number;
  /** Whether the producer's container carries the BCRS Deposit Mark */
  hasDepositMark: boolean;
  /** Brand / product name for display */
  productName?: string;
  /** Producer / company name */
  producer?: string;
  /** Public page the barcode, size and eligibility were verified against (http/https) */
  sourceUrl?: string;
  /** Date the source page was checked (YYYY-MM-DD) */
  checkedAt?: string;
}

export interface EligibilityResult {
  verdict: EligibilityVerdict;
  /** Human-readable reason */
  reason: string;
  /** Machine-readable reason code */
  code?: EligibilityCode;
  /** The matched registry entry, if any */
  entry?: DepositMarkEntry;
  /** Canonical 14-digit GTIN the verdict was computed for, when the input was valid */
  gtin14?: string;
  /** Whether a product registry with at least one entry is loaded */
  registryLoaded?: boolean;
}

/**
 * A replaceable, versioned product registry.
 *
 * The bundled one (`public/bcrs-products.json`) is a curated starter list:
 * single-container beverage bottles checked against their NTUC FairPrice
 * product pages (barcode, size, `isBCRS` flag, `+$0.10` deposit, pack type),
 * each row carrying its `sourceUrl` and `checkedAt` date and no invented
 * barcodes. It is loaded automatically on a fresh install. Barcodes outside the
 * list stay `uncertain`. A larger registry can be dropped at the same URL with
 * a higher `version`, or the user can load a registry JSON file from their
 * device in Settings → Load product registry (see `import.ts`).
 */
export interface EligibilityDatabase {
  /** Registry version; a higher version replaces a cached copy */
  version: number;
  /** ISO 8601 timestamp of last sync, or null when the bundled seed is used */
  lastSynced: string | null;
  /** Human-readable provenance, shown in Settings */
  source: string;
  /** Optional free-text notes from the registry author */
  notes?: string;
  entries: DepositMarkEntry[];
}
