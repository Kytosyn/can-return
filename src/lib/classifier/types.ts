/**
 * Packaging categories for BCRS eligibility classification.
 *
 * Each category maps to a BCRS material type:
 *   can/steel       → steel
 *   bottle/plastic  → pet
 *   bottle/glass    → glass (not covered by BCRS)
 *   packet/tetrapak → other (not covered by BCRS)
 *
 * There is deliberately no "can/aluminium" category: ImageNet-1k has no
 * drinks-can class and no ImageNet class maps to an aluminium can, so such a
 * category could never be reached from the on-device model. A drinks can
 * cannot be identified from an ImageNet label.
 *
 * NOTE: a visual guess is NOT an eligibility verdict. Eligibility comes from
 * the barcode lookup (`checkEligibility`), never from this module.
 */
export type PackagingCategory =
  | "can/steel"
  | "bottle/plastic"
  | "bottle/glass"
  | "packet/tetrapak";

export type PackagingMaterial = "aluminium" | "steel" | "pet" | "glass" | "other";

export interface ClassificationPrediction {
  category: PackagingCategory;
  /** Probability MobileNet assigned to the mapped ImageNet class (0–1). */
  confidence: number;
  /** The ImageNet-1k class name that mapped to this category. */
  imagenetClass: string;
}

export interface ClassificationResult {
  /**
   * Always true. There are no labelled BCRS reference embeddings yet, so every
   * container guess is a heuristic from pretrained ImageNet labels and must be
   * surfaced as experimental. It must never change an eligibility verdict.
   */
  experimental: true;
  /**
   * True only when the model's top-1 ImageNet label maps to a packaging
   * category and its probability is at least CONFIDENT_MATCH_PROBABILITY
   * (0.15). A mapped label lower in the top-K is never a match.
   */
  matched: boolean;
  /** Provenance of the signal (real pretrained model, documented in README). */
  source: "mobilenet-v2-imagenet-1k";
  /** Top-1-mapped packaging category when matched, or null otherwise. */
  category: PackagingCategory | null;
  /** Human-readable label, or null when nothing matched. */
  label: string | null;
  /** Probability of the top-1-mapped ImageNet class (0–1), 0 when unmatched. */
  confidence: number;
  /**
   * Mapped categories sorted by confidence (top 3). Kept for transparency even
   * when unmatched — a mapped label below the bar is never a match.
   */
  predictions: ClassificationPrediction[];
  /** Material hint derived from the guess, or null when unmatched. */
  materialHint: PackagingMaterial | null;
  /** Raw top ImageNet labels for transparency (unfiltered model output). */
  rawTop: Array<{ className: string; probability: number }>;
  /** Short explanation shown to users. */
  reason: string;
}

export interface ClassifierState {
  /** Whether the model has finished loading */
  ready: boolean;
  /** Loading progress message */
  loadingMessage: string | null;
  /** Any error during model loading */
  error: string | null;
}

/** Reference embedding stored per category for few-shot classification */
export interface ReferenceEmbedding {
  category: PackagingCategory;
  /** 1280-dim MobileNet v2 embedding, stored as Float32Array-compatible numbers */
  embedding: number[];
}

/** Shape of the cached reference embeddings file (none are shipped yet) */
export interface ReferenceEmbeddingsStore {
  version: number;
  generatedAt: string;
  /** Documented source of the labelled reference images used to compute these. */
  source: string;
  embeddings: ReferenceEmbedding[];
}
