import type {
  PackagingCategory,
  PackagingMaterial,
  ClassificationResult,
  ClassifierState,
} from "./types";

// --- Constants ---

const CATEGORY_META: Record<
  PackagingCategory,
  { material: PackagingMaterial; label: string }
> = {
  "can/aluminium": { material: "aluminium", label: "Aluminium Can" },
  "can/steel": { material: "steel", label: "Steel Can" },
  "bottle/plastic": { material: "pet", label: "Plastic Bottle (PET)" },
  "bottle/glass": { material: "glass", label: "Glass Bottle" },
  "packet/tetrapak": { material: "other", label: "Tetra Pak / Carton" },
};

/**
 * ImageNet-1k class names (exactly as returned by
 * @tensorflow-models/mobilenet, which loads Google's MobileNet v2 weights
 * trained on ImageNet-1k) mapped to a packaging category.
 *
 * This is a heuristic label map, NOT a trained BCRS classifier:
 *  - ImageNet has no "aluminium drinks can" class, so cans other than
 *    "milk can" cannot be recognised. That limitation is surfaced in the UI.
 *  - Some classes are ambiguous in the real world (beer bottles can be glass
 *    or aluminium; "pop bottle" is usually PET).
 *  - The probabilities are ImageNet class probabilities, not calibrated
 *    packaging probabilities.
 *
 * Reference embeddings computed from labelled container photos are still the
 * intended long-term path; until they exist this map is the only signal and
 * every result is labelled "experimental".
 */
const IMAGENET_CLASS_TO_CATEGORY: Record<string, PackagingCategory> = {
  "beer bottle": "bottle/glass",
  "wine bottle": "bottle/glass",
  "pop bottle, soda bottle": "bottle/plastic",
  "water bottle": "bottle/plastic",
  "milk can": "can/steel",
  carton: "packet/tetrapak",
};

/**
 * Minimum ImageNet probability for a mapped label to count as a match.
 * Uncalibrated heuristic: top-10 always contains something, so a low-probability
 * mapped label is treated as "no confident match" instead of a guess.
 */
const MIN_MATCH_PROBABILITY = 0.05;

const TOP_K = 10;

/**
 * MobileNet v2 (alpha 1.0, 224px, ImageNet-1k) graph model, TensorFlow.js
 * format. Source: Google's tfjs-models GCS bucket (Apache-2.0 MobileNet v2
 * weights converted to TFJS; CORS `*`). The tfhub.dev URLs that
 * @tensorflow-models/mobilenet 2.1.0 hardcodes return 404 as of 31 Dec 2026,
 * so the model is pinned here explicitly.
 */
export const MOBILENET_MODEL_URL =
  "https://storage.googleapis.com/tfjs-models/savedmodel/mobilenet_v2_1.0_224/model.json";
/** Input range of the GCS-hosted model (TF-Hub classification signature). */
export const MOBILENET_INPUT_RANGE: [number, number] = [0, 1];

// --- Singleton state ---

let mobilenetModel: any = null;
let tf: any = null;
let state: ClassifierState = { ready: false, loadingMessage: null, error: null };
const listeners = new Set<(s: ClassifierState) => void>();

function notifyListeners() {
  listeners.forEach((fn) => fn({ ...state }));
}

export function subscribeClassifier(fn: (s: ClassifierState) => void): () => void {
  listeners.add(fn);
  fn({ ...state });
  return () => listeners.delete(fn);
}

export function getClassifierState(): ClassifierState {
  return { ...state };
}

// --- Model loading ---

export async function initClassifier(): Promise<void> {
  if (state.ready) return;
  if (state.loadingMessage) return; // already loading

  state = { ready: false, loadingMessage: "Loading TensorFlow.js…", error: null };
  notifyListeners();

  try {
    // Dynamic import to code-split the heavy TF.js bundle
    tf = await import("@tensorflow/tfjs");

    state.loadingMessage = "Loading MobileNet model (~14 MB, cached after first load)…";
    notifyListeners();

    const mobilenet = await import("@tensorflow-models/mobilenet");
    mobilenetModel = await mobilenet.load({
      version: 2,
      alpha: 1.0,
      modelUrl: MOBILENET_MODEL_URL,
      inputRange: MOBILENET_INPUT_RANGE,
    });

    state = { ready: true, loadingMessage: null, error: null };
    notifyListeners();
  } catch (err: any) {
    state = {
      ready: false,
      loadingMessage: null,
      error: `Failed to load model: ${err.message}`,
    };
    notifyListeners();
    throw err;
  }
}

// --- Inference ---

/**
 * Compute a MobileNet v2 embedding (1280-dim Float32Array) from an image element.
 * Kept for a future real reference-embedding dataset; no embeddings are shipped
 * today, so nothing consumes this yet.
 */
export async function computeEmbedding(
  image: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement,
): Promise<Float32Array> {
  if (!mobilenetModel || !tf) throw new Error("Classifier not initialised");

  // mobilenet.infer returns a 3D tensor; passing true gives the internal activation
  const activation = mobilenetModel.infer(image, true);
  const squeezed = activation.squeeze();
  const arr = await squeezed.data();
  activation.dispose();
  squeezed.dispose();
  return new Float32Array(arr);
}

/**
 * Experimental container guess from real pretrained ImageNet labels.
 *
 * No random vectors: output is the MobileNet v2 ImageNet softmax, mapped through
 * IMAGENET_CLASS_TO_CATEGORY above. Always marked `experimental: true` and
 * carries no BCRS eligibility field — callers must not use it for a verdict.
 */
export async function classifyPackaging(
  image: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement,
): Promise<ClassificationResult> {
  if (!state.ready) throw new Error("Classifier not initialised — call initClassifier() first");

  const classified: Array<{ className: string; probability: number }> =
    await mobilenetModel.classify(image, TOP_K);

  const rawTop = classified.map((p) => ({
    className: p.className,
    probability: p.probability,
  }));

  const byCategory = new Map<
    PackagingCategory,
    { confidence: number; imagenetClass: string }
  >();
  for (const pred of rawTop) {
    const category = IMAGENET_CLASS_TO_CATEGORY[pred.className];
    if (!category || pred.probability < MIN_MATCH_PROBABILITY) continue;
    const existing = byCategory.get(category);
    if (!existing || pred.probability > existing.confidence) {
      byCategory.set(category, {
        confidence: pred.probability,
        imagenetClass: pred.className,
      });
    }
  }

  if (byCategory.size === 0) {
    return {
      experimental: true,
      matched: false,
      source: "mobilenet-v2-imagenet-1k",
      category: null,
      label: null,
      confidence: 0,
      predictions: [],
      materialHint: null,
      rawTop,
      reason:
        "No ImageNet label matched a beverage container. This is an experimental guess only.",
    };
  }

  const predictions = Array.from(byCategory.entries())
    .map(([category, v]) => ({
      category,
      confidence: v.confidence,
      imagenetClass: v.imagenetClass,
    }))
    .sort((a, b) => b.confidence - a.confidence);

  const best = predictions[0];
  const meta = CATEGORY_META[best.category];

  return {
    experimental: true,
    matched: true,
    source: "mobilenet-v2-imagenet-1k",
    category: best.category,
    label: meta.label,
    confidence: best.confidence,
    predictions: predictions.slice(0, 3),
    materialHint: meta.material,
    rawTop,
    reason: `Experimental guess from the ImageNet label "${best.imagenetClass}". Not a BCRS eligibility verdict.`,
  };
}

// --- Utilities ---

/**
 * Utility: capture a still frame from a video element to a canvas.
 * Useful for passing to classifyPackaging().
 */
export function videoToCanvas(video: HTMLVideoElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(video, 0, 0);
  return canvas;
}

/**
 * Utility: load an image file (from <input type="file">) into an HTMLImageElement.
 */
export function fileToImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Failed to load image"));
    };
    img.src = url;
  });
}
