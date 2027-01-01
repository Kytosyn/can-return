import { useTranslation } from "react-i18next";
import type { EligibilityResult as Result } from "../../lib/eligibility/types";

const verdictKeys = {
  eligible: { bg: "bg-green-950", border: "border-green-800", icon: "✅", color: "text-green-400" },
  not_eligible: { bg: "bg-red-950", border: "border-red-800", icon: "❌", color: "text-red-400" },
  uncertain: { bg: "bg-amber-950", border: "border-amber-800", icon: "⚠️", color: "text-amber-400" },
};

/** Hostname of a registry entry's source page, for the provenance line. */
function sourceHost(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

interface Props {
  result: Result;
  barcode: string;
  onScanAgain: () => void;
  onFindNearby: () => void;
}

export function EligibilityResultCard({ result, barcode, onScanAgain, onFindNearby }: Props) {
  const { t } = useTranslation();
  const config = verdictKeys[result.verdict];
  const titleKey = result.verdict === "eligible" ? "eligible" : result.verdict === "not_eligible" ? "notEligible" : "uncertain";
  const host = sourceHost(result.entry?.sourceUrl);

  return (
    <div className="flex flex-col gap-4 px-4">
      <div className={`${config.bg} ${config.border} border rounded-2xl p-5 text-center`}>
        <span className="text-4xl block mb-2">{config.icon}</span>
        <h2 className={`text-lg font-bold ${config.color}`}>{t(`eligibility.${titleKey}`)}</h2>
        <p className="text-sm text-gray-400 mt-2">{result.reason}</p>
        {result.entry?.productName && (
          <p className="text-sm font-medium text-gray-200 mt-1">{result.entry.productName}</p>
        )}
        {host && result.entry?.sourceUrl && (
          <p className="text-xs text-gray-500 mt-1">
            <a
              href={result.entry.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-gray-300"
            >
              {t("eligibility.entrySource", { host, date: result.entry.checkedAt ?? "—" })}
            </a>
          </p>
        )}
        <p className="text-xs text-gray-500 mt-2 font-mono">{barcode}</p>
      </div>

      {result.verdict === "uncertain" && (
        <div className="bg-amber-950/60 border border-amber-800 rounded-2xl p-4">
          <p className="text-sm text-amber-200">{t("eligibility.uncertainHint")}</p>
        </div>
      )}

      {result.verdict === "eligible" && (
        <div className="bg-blue-950 border border-blue-800 rounded-2xl p-4">
          <h3 className="font-semibold text-blue-300 mb-2">{t("eligibility.howToRedeem")}</h3>
          <ul className="text-sm text-blue-300 space-y-1.5">
            <li><strong>{t("eligibility.paylah")}</strong> {t("eligibility.paylahSteps")}</li>
            <li><strong>{t("eligibility.ezlink")}</strong> {t("eligibility.ezlinkSteps")}</li>
            <li className="text-xs text-blue-400 mt-2">{t("eligibility.noPayment")}</li>
          </ul>
        </div>
      )}

      <div className="flex gap-3">
        <button onClick={onScanAgain} className="flex-1 py-3 rounded-xl border border-gray-700 text-gray-300 font-medium active:bg-gray-800">
          {t("eligibility.scanAgain")}
        </button>
        {result.verdict !== "not_eligible" && (
          <button onClick={onFindNearby} className="flex-1 py-3 rounded-xl bg-brand-600 text-white font-medium active:bg-brand-700">
            {t("eligibility.findReturnPoints")}
          </button>
        )}
      </div>
    </div>
  );
}
