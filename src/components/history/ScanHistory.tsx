import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../ui/Button";
import {
  clearScanHistory,
  getScanHistory,
  removeScanRecord,
  type ScanRecord,
} from "../../lib/storage/local";

/** Last-scan verdict → i18n key (the same copy the scan result uses). */
const VERDICT_KEYS: Record<string, string> = {
  eligible: "eligibility.eligible",
  not_eligible: "eligibility.notEligible",
  uncertain: "eligibility.uncertain",
};

const VERDICT_TONES: Record<string, string> = {
  eligible: "text-green-400",
  not_eligible: "text-red-400",
  uncertain: "text-amber-300",
};

function localeFor(lang: string): string {
  return lang === "zh"
    ? "zh-CN"
    : lang === "ms"
      ? "ms-MY"
      : lang === "ta"
        ? "ta-IN"
        : "en-SG";
}

function formatScannedAt(iso: string, locale: string): string {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return iso;
  return when.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
}

/**
 * Recent scans kept on this device (IndexedDB `bcrs:scan-history`, last 50).
 * This is what the privacy notice means by "revisit results": the scan
 * store writes a record per scan, and this list reads, removes and clears it.
 */
export function ScanHistory() {
  const { t, i18n } = useTranslation();
  const [history, setHistory] = useState<ScanRecord[] | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [cleared, setCleared] = useState(false);
  const locale = localeFor(i18n.language);

  useEffect(() => {
    let cancelled = false;
    getScanHistory()
      .then((records) => {
        if (!cancelled) setHistory(records);
      })
      .catch(() => {
        if (!cancelled) setHistory([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleClear = async () => {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    try {
      await clearScanHistory();
      setHistory([]);
      setCleared(true);
    } catch {
      // Leave the list as-is: if the delete failed the records are still there.
    } finally {
      setConfirming(false);
    }
  };

  const handleRemove = async (record: ScanRecord) => {
    try {
      await removeScanRecord(record.barcode, record.scannedAt);
      setHistory((prev) =>
        (prev ?? []).filter(
          (r) => !(r.barcode === record.barcode && r.scannedAt === record.scannedAt),
        ),
      );
    } catch {
      // Keep the row: the delete did not persist.
    }
  };

  return (
    <div className="border border-gray-800 rounded-xl p-4">
      <p className="font-medium text-white">{t("settings.recentScansDesc")}</p>

      {history === null ? (
        <p className="text-xs text-gray-400 mt-2">{t("settings.recentScansLoading")}</p>
      ) : history.length === 0 ? (
        <p className="text-xs text-gray-400 mt-2">{t("settings.recentScansEmpty")}</p>
      ) : (
        <ul className="mt-3 space-y-2" aria-label={t("settings.recentScansTitle")}>
          {history.map((record) => {
            const verdictKey = VERDICT_KEYS[record.verdict];
            const verdictLabel = verdictKey ? t(verdictKey) : record.verdict;
            const verdictTone = VERDICT_TONES[record.verdict] ?? "text-gray-300";
            return (
              <li
                key={`${record.barcode}-${record.scannedAt}`}
                className="flex items-start justify-between gap-3 border-b border-gray-800 pb-2 last:border-0 last:pb-0"
              >
                <div className="min-w-0">
                  <p className="text-sm text-white truncate">
                    {record.productName || t("settings.recentScansUnknownProduct")}
                  </p>
                  <p className="text-xs text-gray-400 font-mono break-all">{record.barcode}</p>
                  <p className={`text-xs ${verdictTone}`}>{verdictLabel}</p>
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <p className="text-xs text-gray-500">
                    {formatScannedAt(record.scannedAt, locale)}
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleRemove(record)}
                    aria-label={t("settings.recentScansRemove", { barcode: record.barcode })}
                    className="text-xs text-gray-400 hover:text-white px-2 py-1 rounded-lg active:bg-gray-700"
                  >
                    {t("settings.recentScansRemoveLabel")}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {history !== null && history.length > 0 && (
        <div className="mt-3">
          <Button
            variant={confirming ? "danger" : "secondary"}
            size="sm"
            onClick={() => void handleClear()}
            onBlur={() => setConfirming(false)}
          >
            {confirming ? t("settings.recentScansConfirmClear") : t("settings.recentScansClear")}
          </Button>
        </div>
      )}

      {cleared && (
        <p role="status" aria-live="polite" className="text-xs text-green-400 mt-2">
          {t("settings.recentScansCleared")}
        </p>
      )}
    </div>
  );
}
