import { useTranslation } from "react-i18next";
import type { ClassificationResult } from "../../lib/classifier/types";

const categoryIcons: Record<string, string> = {
  "can/aluminium": "🥫", "can/steel": "🥫", "bottle/plastic": "🧴", "bottle/glass": "🍾", "packet/tetrapak": "🧃",
};

interface Props {
  result: ClassificationResult;
  onScanAgain: () => void;
}

/**
 * Experimental container guess card.
 *
 * Deliberately carries NO eligibility verdict: visual classification can only
 * be an experimental hint until labelled BCRS reference embeddings exist.
 * Eligibility always comes from the barcode lookup.
 */
export function ClassificationResultCard({ result, onScanAgain }: Props) {
  const { t } = useTranslation();
  const icon = (result.category && categoryIcons[result.category]) ?? "📦";

  return (
    <div className="flex flex-col gap-4 px-4">
      <div className="border rounded-2xl p-5 text-center bg-amber-950 border-amber-800">
        <div className="flex items-center justify-center gap-2 mb-2">
          <span className="text-4xl">{icon}</span>
          <span className="px-2 py-0.5 rounded-full bg-amber-900 text-amber-300 text-[11px] font-semibold uppercase tracking-wide">
            {t("classification.experimental", { defaultValue: "Experimental" })}
          </span>
        </div>
        <h2 className="text-lg font-bold text-amber-200">
          {result.matched && result.label
            ? result.label
            : t("classification.noMatch", { defaultValue: "No confident container match" })}
        </h2>
        {result.matched && (
          <p className="text-sm text-gray-400 mt-1">
            {t("classification.labelProbability", {
              pct: Math.round(result.confidence * 100),
              defaultValue: "ImageNet label probability: {{pct}}%",
            })}
          </p>
        )}
        <p className="text-xs text-gray-500 mt-1">{result.reason}</p>
      </div>

      {result.predictions.length > 0 && (
        <div className="border border-gray-800 rounded-xl p-4">
          <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
            {t("classification.allPredictions", { defaultValue: "All predictions" })}
          </h3>
          <div className="space-y-2">
            {result.predictions.map((p, i) => (
              <div key={p.category} className="flex items-center gap-2">
                <span className="text-lg">{categoryIcons[p.category] ?? "📦"}</span>
                <div className="flex-1">
                  <div className="flex justify-between text-sm">
                    <span className="text-gray-200">{p.category.replace("/", " / ")}</span>
                    <span className="text-gray-400">{Math.round(p.confidence * 100)}%</span>
                  </div>
                  <p className="text-[11px] text-gray-500">ImageNet: {p.imagenetClass}</p>
                  <div className="mt-0.5 h-1.5 bg-gray-800 rounded-full overflow-hidden">
                    <div className={`h-full rounded-full ${i === 0 ? "bg-amber-500" : "bg-gray-300"}`} style={{ width: `${Math.round(p.confidence * 100)}%` }} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="bg-amber-950 border border-amber-800 rounded-xl p-4 text-sm text-amber-300">
        {t("classification.experimentalCaveat", {
          defaultValue:
            "Experimental — a guess from ImageNet labels, not a BCRS eligibility verdict. It cannot mark a container eligible or ineligible. Scan the barcode for an eligibility check.",
        })}
      </div>

      <div className="flex gap-3">
        <button onClick={onScanAgain} className="flex-1 py-3 rounded-xl border border-gray-700 text-gray-300 font-medium active:bg-gray-800">
          {t("classification.scanAnother", { defaultValue: "Scan Another" })}
        </button>
      </div>
    </div>
  );
}
