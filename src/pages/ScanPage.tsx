import { Suspense, lazy, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { UnifiedScanner } from "../components/scanner/UnifiedScanner";
import { ManualEntry } from "../components/scanner/ManualEntry";
import { EligibilityResultCard } from "../components/results/EligibilityResult";
import { ClassificationResultCard } from "../components/results/ClassificationResult";
import { useAppStore } from "../store";
import type { EligibilityResult } from "../lib/eligibility/types";

// The identify tab is the only other consumer of the TF.js classifier, so it
// is code-split: the classifier chunk (1.95 MB) loads when that tab is opened
// (or, in the live scanner, when the camera starts) and never on first paint.
const PackageScanner = lazy(() =>
  import("../components/scanner/PackageScanner").then((m) => ({ default: m.PackageScanner })),
);

type ScanMode = "scan" | "manual" | "identify";

export function ScanPage() {
  const { t } = useTranslation();
  const [mode, setMode] = useState<ScanMode>("scan");
  const {
    lastScan, scanBarcode, clearLastScan,
    lastClassification, classifyContainer, clearLastClassification,
  } = useAppStore();
  const navigate = useNavigate();

  const handleManual = async (barcode: string) => {
    await scanBarcode(barcode);
  };

  const handleEligibilityResult = async (barcode: string, _result: EligibilityResult) => {
    await scanBarcode(barcode);
  };

  if (lastScan) {
    return (
      <div className="pt-6">
        <EligibilityResultCard
          result={lastScan.result}
          barcode={lastScan.barcode}
          onScanAgain={clearLastScan}
          onFindNearby={() => navigate("/nearby")}
        />
      </div>
    );
  }

  return (
    <div className="px-4 pt-6 space-y-6">
      <div className="text-center">
        <h1 className="text-2xl font-bold text-ink">{t("app.name")}</h1>
        <p className="text-sm text-gray-400 mt-1">{t("app.tagline")}</p>
      </div>

      <div className="flex rounded-xl bg-gray-800 p-1" role="group" aria-label={t("scan.modeGroup")}>
        <button
          type="button"
          aria-pressed={mode === "scan"}
          onClick={() => setMode("scan")}
          className={`flex-1 min-h-[44px] py-2 rounded-lg text-sm font-medium transition-colors ${
            mode === "scan" ? "bg-gray-700 shadow text-ink" : "text-gray-400"
          }`}
        >
          {t("scan.barcode")}
        </button>
        <button
          type="button"
          aria-pressed={mode === "manual"}
          onClick={() => setMode("manual")}
          className={`flex-1 min-h-[44px] py-2 rounded-lg text-sm font-medium transition-colors ${
            mode === "manual" ? "bg-gray-700 shadow text-ink" : "text-gray-400"
          }`}
        >
          {t("scan.manual")}
        </button>
        <button
          type="button"
          aria-pressed={mode === "identify"}
          onClick={() => setMode("identify")}
          className={`flex-1 min-h-[44px] py-2 rounded-lg text-sm font-medium transition-colors ${
            mode === "identify" ? "bg-gray-700 shadow text-ink" : "text-gray-400"
          }`}
        >
          {t("scan.identify", { defaultValue: "Identify (experimental)" })}
        </button>
      </div>

      {mode === "scan" && <UnifiedScanner onEligibilityResult={handleEligibilityResult} />}
      {mode === "manual" && <ManualEntry onSubmit={handleManual} />}
      {mode === "identify" && (
        lastClassification ? (
          <ClassificationResultCard
            result={lastClassification}
            onScanAgain={clearLastClassification}
          />
        ) : (
          <Suspense
            fallback={
              <p role="status" className="text-sm text-center text-muted">
                {t("app.loading")}
              </p>
            }
          >
            <PackageScanner
              onClassified={classifyContainer}
              onError={(message) => console.warn("Identify failed:", message)}
            />
          </Suspense>
        )
      )}

      <p className="text-xs text-center text-muted">
        {mode === "identify" ? t("scan.privacyNoteIdentify") : t("scan.privacyNote")}
      </p>
    </div>
  );
}
