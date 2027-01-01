import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { detectDepositMark } from "../../lib/deposit-mark/detector";
// The classifier (TF.js + MobileNet, 1.95 MB of JS plus a ~14 MB model) is
// loaded on demand when the camera starts — a type-only import here keeps the
// module out of the scan page's static imports, so nothing classifier-related
// is fetched before someone actually scans.
type ClassifierModule = typeof import("../../lib/classifier/packaging-classifier");
import { getDetector } from "../../lib/barcode/scanner";
import {
  initialBarcodeLockState,
  noteBarcodeSeen,
  noteFrameWithoutBarcode,
  shouldAcceptBarcode,
  type BarcodeLockState,
} from "../../lib/scanner/lock";
import type { ClassificationResult, ClassifierState } from "../../lib/classifier/types";
import type { DepositMarkDetection } from "../../lib/deposit-mark/types";
import type { EligibilityResult } from "../../lib/eligibility/types";
import { Button } from "../ui/Button";

// Detection intervals (ms). Every pass is also guarded by an in-flight flag so
// slow frames can never stack overlapping passes (important for the zxing-wasm
// polyfill on iOS Safari and for the synchronous deposit-mark analysis).
const BARCODE_INTERVAL = 200;    // cached detector; one detect() in flight at a time
const CLASSIFY_INTERVAL = 1200;  // MobileNet classify
const DEPOSIT_INTERVAL = 1500;   // raised from 1200; one pass budget < 250 ms
const BLUR_THRESHOLD = 30;       // Laplacian variance threshold

interface LiveResults {
  barcode: string | null;
  eligibility: EligibilityResult | null;
  classification: ClassificationResult | null;
  depositMark: DepositMarkDetection | null;
}

interface Props {
  onEligibilityResult: (barcode: string, result: EligibilityResult) => void;
}

/**
 * Live overlay lock stage:
 * - "idle": nothing scanned yet, show the first-scan hint;
 * - "locked": a verdict is held, show "Scan next";
 * - "released": the lock timed out after a barcode-free frame, hint returns.
 */
type BarcodeStage = "idle" | "locked" | "released";

export function UnifiedScanner({ onEligibilityResult }: Props) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const animFrameRef = useRef<number>(0);

  // Stale-closure fix: the rAF loop reads readiness/in-flight state from refs,
  // never from the render-time closure values (which used to freeze at
  // classifierState.ready === false and processing === false forever).
  const classifierReadyRef = useRef(false);
  const inFlightRef = useRef({ barcode: false, classify: false, deposit: false });
  const onEligibilityResultRef = useRef(onEligibilityResult);
  useEffect(() => {
    onEligibilityResultRef.current = onEligibilityResult;
  }, [onEligibilityResult]);

  const lastClassifyRef = useRef(0);
  const lastDepositRef = useRef(0);
  const lastBarcodeRef = useRef(0);
  // Barcode lock state machine (src/lib/scanner/lock.ts): accepts one verdict,
  // holds it while the barcode stays in frame, releases it after
  // RELEASE_AFTER_MS of barcode-free frames so the next container scans.
  const barcodeLockRef = useRef<BarcodeLockState>(initialBarcodeLockState());

  const classifierModuleRef = useRef<ClassifierModule | null>(null);
  const classifierUnsubRef = useRef<(() => void) | null>(null);
  const classifierLoadingRef = useRef(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [classifierState, setClassifierState] = useState<ClassifierState>({
    ready: false, loadingMessage: null, error: null,
  });
  const [results, setResults] = useState<LiveResults>({
    barcode: null, eligibility: null, classification: null, depositMark: null,
  });
  const [processing, setProcessing] = useState({ classify: false, deposit: false });
  const [barcodeStage, setBarcodeStage] = useState<BarcodeStage>("idle");

  // On-demand classifier: the TF.js/MobileNet chunk and model are fetched when
  // the camera starts (never on page load). The classifier is experimental and
  // never blocks a verdict, so a failed chunk or model download just leaves the
  // AI chip inactive — the barcode path is unaffected.
  const loadClassifier = useCallback(async () => {
    if (classifierModuleRef.current || classifierLoadingRef.current) return;
    classifierLoadingRef.current = true;
    try {
      const mod = await import("../../lib/classifier/packaging-classifier");
      classifierModuleRef.current = mod;
      classifierUnsubRef.current = mod.subscribeClassifier((s) => {
        classifierReadyRef.current = s.ready;
        setClassifierState(s);
      });
      await mod.initClassifier();
    } catch {
      // Model or chunk unavailable (offline first run, blocked request).
    } finally {
      classifierLoadingRef.current = false;
    }
  }, []);

  useEffect(() => {
    return () => {
      classifierUnsubRef.current?.();
      classifierUnsubRef.current = null;
    };
  }, []);

  // --- Blur detection ---
  const isFrameClear = useCallback((video: HTMLVideoElement): boolean => {
    const canvas = canvasRef.current;
    if (!canvas) return true;
    const ctx = canvas.getContext("2d");
    if (!ctx) return true;

    // Downsample for speed
    const w = 160, h = 120;
    canvas.width = w;
    canvas.height = h;
    ctx.drawImage(video, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;

    // Convert to grayscale
    const gray = new Float32Array(w * h);
    for (let i = 0; i < gray.length; i++) {
      const idx = i * 4;
      gray[i] = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    }

    // Laplacian variance
    let sum = 0, sumSq = 0, count = 0;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const lap = -4 * gray[y * w + x]
          + gray[(y - 1) * w + x] + gray[(y + 1) * w + x]
          + gray[y * w + (x - 1)] + gray[y * w + (x + 1)];
        sum += lap;
        sumSq += lap * lap;
        count++;
      }
    }
    const mean = sum / count;
    const variance = sumSq / count - mean * mean;
    return variance > BLUR_THRESHOLD;
  }, []);

  const stopCamera = useCallback(() => {
    cancelAnimationFrame(animFrameRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraActive(false);
  }, []);

  // --- Detection loop ---
  // Uses only refs + stable setters, so it never captures stale render state.
  const startDetectionLoop = useCallback(() => {
    // A frame with no barcode: let the lock release once the frame has been
    // barcode-free for RELEASE_AFTER_MS. On release only the live overlay's
    // verdict is cleared — the stored verdict (store / result card) stays.
    const noteEmptyFrame = (now: number) => {
      const before = barcodeLockRef.current;
      const after = noteFrameWithoutBarcode(before, now);
      barcodeLockRef.current = after;
      if (before.locked && !after.locked) {
        setBarcodeStage("released");
        setResults((r) => ({ ...r, barcode: null, eligibility: null }));
      }
    };

    const runBarcodePass = async (video: HTMLVideoElement) => {
      inFlightRef.current.barcode = true;
      lastBarcodeRef.current = performance.now();
      try {
        // Cached detector: native BarcodeDetector where available, zxing-wasm
        // polyfill on iOS Safari/Firefox. Constructed once, not per tick.
        const detector = await getDetector();
        const detected = await detector.detect(video);
        const now = performance.now();
        if (detected.length > 0) {
          const accept = shouldAcceptBarcode(barcodeLockRef.current, now);
          // Always recorded: refreshes lastSeenAt while locked so holding the
          // same barcode in frame keeps its verdict; lockedAt only moves on
          // acceptance.
          barcodeLockRef.current = noteBarcodeSeen(barcodeLockRef.current, now);
          if (accept) {
            const raw = detected[0].rawValue;
            setBarcodeStage("locked");
            setResults((r) => ({ ...r, barcode: raw }));
            // Dispatch eligibility check (barcode data only — never visual guesses)
            const { checkEligibility } = await import("../../lib/eligibility/matcher");
            const { useAppStore } = await import("../../store");
            const db = useAppStore.getState().eligibilityDb;
            const eligibility = checkEligibility(raw, db);
            setResults((r) => ({ ...r, eligibility }));
            onEligibilityResultRef.current(raw, eligibility);
          }
        } else {
          noteEmptyFrame(now);
        }
      } catch {
        // No barcode in frame or detector frame error — normal. Count it as a
        // barcode-free frame so a broken detector can never hold the lock.
        noteEmptyFrame(performance.now());
      } finally {
        inFlightRef.current.barcode = false;
      }
    };

    const runClassifyPass = async (video: HTMLVideoElement) => {
      const classifier = classifierModuleRef.current;
      if (!classifier) return;
      inFlightRef.current.classify = true;
      lastClassifyRef.current = performance.now();
      setProcessing((p) => ({ ...p, classify: true }));
      try {
        const canvas = classifier.videoToCanvas(video);
        const classification = await classifier.classifyPackaging(canvas);
        setResults((r) => ({ ...r, classification }));
      } catch {
        // Skip frame
      } finally {
        inFlightRef.current.classify = false;
        setProcessing((p) => ({ ...p, classify: false }));
      }
    };

    const runDepositPass = (video: HTMLVideoElement) => {
      // Mark in flight immediately, then yield one macrotask so the "Checking"
      // indicator can paint before the synchronous analysis runs.
      inFlightRef.current.deposit = true;
      lastDepositRef.current = performance.now();
      setProcessing((p) => ({ ...p, deposit: true }));
      setTimeout(() => {
        try {
          const depositMark = detectDepositMark(video);
          setResults((r) => ({ ...r, depositMark }));
        } catch {
          // Skip frame
        } finally {
          inFlightRef.current.deposit = false;
          setProcessing((p) => ({ ...p, deposit: false }));
        }
      }, 0);
    };

    const loop = () => {
      const video = videoRef.current;
      if (!video || video.readyState < 2) {
        animFrameRef.current = requestAnimationFrame(loop);
        return;
      }

      const now = performance.now();

      // 1. Barcode detection (every BARCODE_INTERVAL, one detect in flight).
      //    The pass keeps running while the lock is held: barcode-free frames
      //    are what release the lock after RELEASE_AFTER_MS. (Skipping the pass
      //    while locked is what froze the scanner on the first barcode.)
      if (now - lastBarcodeRef.current > BARCODE_INTERVAL && !inFlightRef.current.barcode) {
        void runBarcodePass(video);
      }

      // 2. Experimental container guess (every CLASSIFY_INTERVAL, on clear
      //    frames, one pass in flight, never while deposit analysis runs)
      if (
        now - lastClassifyRef.current > CLASSIFY_INTERVAL
        && classifierReadyRef.current
        && !inFlightRef.current.classify
        && !inFlightRef.current.deposit
        && isFrameClear(video)
      ) {
        void runClassifyPass(video);
      }

      // 3. Deposit mark heuristic (every DEPOSIT_INTERVAL, on clear frames,
      //    at most one pass in flight, never alongside a classify pass)
      if (
        now - lastDepositRef.current > DEPOSIT_INTERVAL
        && !inFlightRef.current.deposit
        && !inFlightRef.current.classify
        && isFrameClear(video)
      ) {
        runDepositPass(video);
      }

      animFrameRef.current = requestAnimationFrame(loop);
    };

    animFrameRef.current = requestAnimationFrame(loop);
  }, [isFrameClear]);

  const startCamera = useCallback(async () => {
    setCameraError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.setAttribute("playsinline", "true");
        await videoRef.current.play();
        setCameraActive(true);
        startDetectionLoop();
        // Camera is live: this is the moment the experimental classifier (and
        // its 1.95 MB TF.js chunk + ~14 MB model) is worth fetching.
        void loadClassifier();
      }
    } catch (err: any) {
      setResults((r) => ({ ...r, barcode: null }));
      setCameraError(
        err?.name === "NotAllowedError" ? t("barcode.cameraDenied") : t("barcode.cameraUnavailable"),
      );
    }
  }, [startDetectionLoop, loadClassifier, t]);

  // Cleanup on unmount
  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const handleReset = useCallback(() => {
    barcodeLockRef.current = initialBarcodeLockState();
    setBarcodeStage("released");
    setResults({ barcode: null, eligibility: null, classification: null, depositMark: null });
  }, []);

  return (
    <div className="flex flex-col gap-4">
      {/* Camera feed with overlay */}
      <div className="relative w-full aspect-[4/3] bg-gray-900 rounded-2xl overflow-hidden">
        <video
          ref={videoRef}
          className="absolute inset-0 w-full h-full object-cover"
          playsInline
          muted
        />
        <canvas ref={canvasRef} className="hidden" />

        {/* Scanning guide overlay */}
        {cameraActive && (
          <div className="absolute inset-0 pointer-events-none">
            {/* Corner brackets */}
            <div className="absolute top-6 left-6 w-12 h-12 border-l-2 border-t-2 border-white/40 rounded-tl-lg" />
            <div className="absolute top-6 right-6 w-12 h-12 border-r-2 border-t-2 border-white/40 rounded-tr-lg" />
            <div className="absolute bottom-6 left-6 w-12 h-12 border-l-2 border-b-2 border-white/40 rounded-bl-lg" />
            <div className="absolute bottom-6 right-6 w-12 h-12 border-r-2 border-b-2 border-white/40 rounded-br-lg" />

            {/* Live results overlay */}
            <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent p-4 pt-12">
              <LiveResultsOverlay
                results={results}
                processing={processing}
                classifierReady={classifierState.ready}
                barcodeStage={barcodeStage}
              />
            </div>

            {/* Status indicators */}
            <div className="absolute top-3 left-3 flex gap-1.5">
              <StatusDot active={cameraActive} label={t("live.statusCamera")} />
              <StatusDot
                active={classifierState.ready}
                label={t("live.statusAi")}
                loading={!classifierState.ready}
              />
              {processing.classify && <StatusDot active label={t("live.statusScanning")} pulse />}
              {processing.deposit && <StatusDot active label={t("live.statusChecking")} pulse />}
            </div>
          </div>
        )}

        {/* Idle state */}
        {!cameraActive && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
            <span className="text-5xl">📷</span>
            <p className="text-white/70 text-sm text-center px-6">
              {t("barcode.tapToScan")}
            </p>
          </div>
        )}
      </div>

      {/* Camera error state (permission denied / no camera): the Start
          Scanning button above stays available as the retry. */}
      {cameraError && (
        <p
          role="alert"
          className="rounded-xl border border-red-800 bg-red-950 px-3 py-2 text-sm text-red-300"
        >
          {cameraError}
        </p>
      )}

      {/* Action buttons */}
      <div className="flex gap-3">
        {!cameraActive ? (
          <Button onClick={startCamera} className="flex-1" size="lg">
            {t("barcode.startScanning")}
          </Button>
        ) : (
          <>
            <Button onClick={stopCamera} variant="secondary" className="flex-1">
              {t("live.stop")}
            </Button>
            {barcodeStage === "locked" && (
              <Button onClick={handleReset} variant="secondary" className="flex-1">
                {t("live.scanNext")}
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// --- Sub-components ---

function StatusDot({ active, label, loading, pulse }: {
  active: boolean; label: string; loading?: boolean; pulse?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${
      active ? "bg-green-900/80 text-green-300" : "bg-gray-800/80 text-muted"
    }`}>
      <span className={`w-1.5 h-1.5 rounded-full ${
        active ? "bg-green-400" : "bg-gray-500"
      } ${pulse ? "animate-pulse" : ""}`} />
      {loading ? t("live.loading") : label}
    </div>
  );
}

function LiveResultsOverlay({ results, processing, classifierReady, barcodeStage }: {
  results: LiveResults;
  processing: { classify: boolean; deposit: boolean };
  classifierReady: boolean;
  barcodeStage: BarcodeStage;
}) {
  const { t } = useTranslation();
  const hasAny = results.barcode || results.classification || results.depositMark;
  // One hint line per lock stage: while the lock is held the overlay says it
  // is waiting for the next container and "Scan next" is available; once the
  // lock releases (or after "Scan next") the scanning hint returns.
  const hint =
    barcodeStage === "locked"
      ? t("live.nextContainer")
      : barcodeStage === "released"
        ? t("live.pointAtNext")
        : t("live.pointAt", { defaultValue: "Point at a beverage container…" });

  if (!hasAny && !processing.classify && !processing.deposit) {
    return (
      <p className="text-white/50 text-xs text-center">
        {hint}
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <p
        className={`text-xs text-center ${
          barcodeStage === "locked" ? "text-white/70" : "text-white/50"
        }`}
        role="status"
        aria-live="polite"
      >
        {hint}
      </p>

      {/* Barcode + eligibility (the only source of an eligibility verdict) */}
      {results.barcode && (
        <div className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm ${
          results.eligibility?.verdict === "eligible"
            ? "bg-green-900/90 text-green-200"
            : results.eligibility?.verdict === "not_eligible"
              ? "bg-red-900/90 text-red-200"
              : "bg-amber-900/90 text-amber-200"
        }`}>
          <span className="text-lg">
            {results.eligibility?.verdict === "eligible" ? "✅"
              : results.eligibility?.verdict === "not_eligible" ? "❌" : "⚠️"}
          </span>
          <div className="flex-1 min-w-0">
            <p className="font-semibold truncate">
              {results.eligibility?.verdict === "eligible"
                ? t("eligibility.eligible")
                : results.eligibility?.verdict === "not_eligible"
                  ? t("eligibility.notEligible")
                  : t("eligibility.uncertain")}
            </p>
            <p className="text-xs opacity-75 font-mono">{results.barcode}</p>
          </div>
        </div>
      )}

      {/* Classification (experimental hint) + deposit mark (suggested) row */}
      <div className="flex gap-2">
        {/* Container type — experimental only, never an eligibility verdict */}
        {results.classification && (
          <div className="flex-1 bg-gray-800/90 rounded-lg px-3 py-2 text-xs">
            <p className="text-gray-400 mb-0.5 flex items-center gap-1">
              <span>{t("live.container", { defaultValue: "Container" })}</span>
              <span className="px-1.5 py-px rounded bg-amber-900/80 text-amber-300 text-[10px] font-semibold uppercase">
                {t("classification.experimental", { defaultValue: "experimental" })}
              </span>
            </p>
            <p className="text-ink font-medium">
              {results.classification.matched && results.classification.label
                ? results.classification.label
                : t("classification.noMatch", { defaultValue: "No confident match" })}
            </p>
            {results.classification.matched && (
              <p className="text-muted">{Math.round(results.classification.confidence * 100)}%</p>
            )}
            <p className="text-amber-400/90 mt-1 leading-tight">
              {t("live.experimentalCaveat", { defaultValue: "Experimental — not a BCRS verdict" })}
            </p>
          </div>
        )}

        {/* Deposit mark — visual template match against the SG Return artwork; not an eligibility verdict (docs/DEPOSIT-MARK-ACCURACY.md) */}
        {results.depositMark && (
          <div className="flex-1 bg-gray-800/90 rounded-lg px-3 py-2 text-xs">
            <p className="text-gray-400 mb-0.5 flex items-center gap-1">
              <span>{t("live.depositMark", { defaultValue: "10c Mark" })}</span>
              <span className="px-1.5 py-px rounded bg-amber-900/80 text-amber-300 text-[10px] font-semibold uppercase">
                {t("live.depositHeuristic", { defaultValue: "template match" })}
              </span>
            </p>
            <p className="font-medium text-gray-300">
              {results.depositMark.detected
                ? t("live.depositSuggested", { defaultValue: "Mark matched" })
                : t("live.depositNotFound", { defaultValue: "Not seen" })}
            </p>
            <p className="text-amber-300/90 mt-1 leading-tight">
              {t("live.depositCaveat", { defaultValue: "Visual template match only — scan the barcode for an eligibility verdict" })}
            </p>
          </div>
        )}

        {/* Loading placeholders */}
        {!results.classification && classifierReady && (
          <div className="flex-1 bg-gray-800/60 rounded-lg px-3 py-2 text-xs animate-pulse">
            <p className="text-muted">{t("live.container", { defaultValue: "Container" })}</p>
            <p className="text-muted">{t("live.scanning", { defaultValue: "Scanning…" })}</p>
          </div>
        )}
        {!results.depositMark && (
          <div className="flex-1 bg-gray-800/60 rounded-lg px-3 py-2 text-xs animate-pulse">
            <p className="text-muted">{t("live.depositMark", { defaultValue: "10c Mark" })}</p>
            <p className="text-muted">{t("live.scanning", { defaultValue: "Scanning…" })}</p>
          </div>
        )}
      </div>
    </div>
  );
}
