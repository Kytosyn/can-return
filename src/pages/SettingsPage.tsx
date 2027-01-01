import { useEffect, useState, type ChangeEvent } from "react";
import { useTranslation, Trans } from "react-i18next";
import { PrivacyNotice } from "../components/privacy/PrivacyNotice";
import { Button } from "../components/ui/Button";
import { clearAllData } from "../lib/storage/local";
import { isReportUploadEnabled, setReportUploadEnabled } from "../lib/reports/consent";
import { registryFileTooLarge, type RegistryImportFailure } from "../lib/eligibility/import";
import { useAppStore } from "../store";

const LANGUAGES = [
  { code: "en", label: "English", flag: "🇬🇧" },
  { code: "zh", label: "中文", flag: "🇨🇳" },
  { code: "ms", label: "Bahasa Melayu", flag: "🇲🇾" },
  { code: "ta", label: "தமிழ்", flag: "🇮🇳" },
];

export function SettingsPage() {
  const { t, i18n } = useTranslation();
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // Report sharing is opt-in and OFF by default (see lib/reports/consent.ts).
  const [shareReports, setShareReports] = useState(false);
  const eligibilityDb = useAppStore((s) => s.eligibilityDb);
  const registryStatus = useAppStore((s) => s.registryStatus);
  const registrySyncing = useAppStore((s) => s.registrySyncing);
  const refreshRegistry = useAppStore((s) => s.refreshRegistry);
  const importRegistryFile = useAppStore((s) => s.importRegistryFile);
  const [importing, setImporting] = useState(false);
  const [importNote, setImportNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const locale = i18n.language === "zh" ? "zh-CN" : i18n.language === "ms" ? "ms-MY" : i18n.language === "ta" ? "ta-IN" : "en-SG";
  const syncedLabel = eligibilityDb.lastSynced
    ? new Date(eligibilityDb.lastSynced).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })
    : t("settings.registryNever");

  useEffect(() => {
    let cancelled = false;
    isReportUploadEnabled()
      .then((on) => { if (!cancelled) setShareReports(on); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const toggleShareReports = async () => {
    const next = !shareReports;
    setShareReports(next);
    try {
      await setReportUploadEnabled(next);
    } catch {
      setShareReports(!next);
    }
  };

  // Load a product registry from a .json file on this device. Refusals leave the
  // registry already installed untouched (see lib/eligibility/import.ts).
  const refusalText = (failure: RegistryImportFailure) =>
    t(`settings.registryImportErrors.${failure.code}`, {
      detail: failure.detail ?? "",
      defaultValue: failure.message,
    });

  const handleRegistryFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    input.value = ""; // allow picking the same file again after editing it
    if (!file) return;
    setImportNote(null);
    // Refuse a huge file on its declared size, before file.text() pulls it into
    // memory; parseRegistryFile re-checks the decoded text as the authority.
    const tooLarge = registryFileTooLarge(file.size);
    if (tooLarge) {
      setImportNote({ tone: "error", text: refusalText(tooLarge) });
      return;
    }
    setImporting(true);
    try {
      const outcome = await importRegistryFile(await file.text());
      if (outcome.ok) {
        const skipped =
          outcome.invalidRows > 0 ? ` ${t("settings.registryImportSkipped", { n: outcome.invalidRows })}` : "";
        setImportNote({
          tone: "ok",
          text: `${t("settings.registryImportSuccess", {
            n: outcome.db.entries.length,
            source: outcome.db.source,
            version: outcome.db.version,
          })}${skipped}`,
        });
      } else {
        setImportNote({ tone: "error", text: refusalText(outcome) });
      }
    } catch {
      setImportNote({
        tone: "error",
        text: t("settings.registryImportErrors.unreadable", {
          defaultValue: "That file could not be read, so nothing was changed.",
        }),
      });
    } finally {
      setImporting(false);
    }
  };

  const handleDelete = async () => {
    if (!confirming) { setConfirming(true); return; }
    await clearAllData();
    setShareReports(false); // Delete Local Data also clears the opt-in flag
    setDeleted(true);
    setConfirming(false);
  };

  return (
    <div className="px-4 pt-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">{t("settings.title")}</h1>
      </div>

      {/* Language selector */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wide">
          {t("settings.language")}
        </h2>
        <div className="grid grid-cols-2 gap-2">
          {LANGUAGES.map((lang) => (
            <button
              key={lang.code}
              onClick={() => i18n.changeLanguage(lang.code)}
              className={`flex items-center gap-2 px-4 py-3 rounded-xl border text-sm font-medium transition-colors ${
                i18n.language === lang.code
                  ? "bg-brand-600 border-brand-500 text-white"
                  : "bg-gray-800 border-gray-700 text-gray-300 active:bg-gray-700"
              }`}
            >
              <span className="text-lg">{lang.flag}</span>
              {lang.label}
            </button>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wide">
          {t("settings.dataPrivacy")}
        </h2>

        <button
          onClick={() => setShowPrivacy(!showPrivacy)}
          className="w-full text-left border border-gray-800 rounded-xl p-4 active:bg-gray-800"
        >
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-white">{t("settings.privacyNotice")}</p>
              <p className="text-xs text-gray-400 mt-0.5">{t("settings.privacyNoticeDesc")}</p>
            </div>
            <span className="text-gray-500">{showPrivacy ? "▲" : "▼"}</span>
          </div>
        </button>

        {showPrivacy && <PrivacyNotice />}

        <div className="border border-gray-800 rounded-xl p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-medium text-white">{t("settings.shareReports")}</p>
              <p className="text-xs text-gray-400 mt-0.5">{t("settings.shareReportsDesc")}</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={shareReports}
              aria-label={t("settings.shareReports")}
              onClick={toggleShareReports}
              className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-brand-500 ${
                shareReports ? "bg-brand-600" : "bg-gray-700"
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${
                  shareReports ? "translate-x-5" : "translate-x-0.5"
                }`}
              />
            </button>
          </div>
          <p className="text-xs text-gray-500 mt-2">
            {shareReports ? t("settings.shareReportsOn") : t("settings.shareReportsOff")}
          </p>
        </div>

        <div className="border border-gray-800 rounded-xl p-4">
          <p className="font-medium text-white mb-1">{t("settings.deleteLocalData")}</p>
          <p className="text-xs text-gray-400 mb-3">{t("settings.deleteDesc")}</p>
          {deleted ? (
            <p className="text-sm text-green-700 font-medium">{t("settings.dataCleared")}</p>
          ) : (
            <Button variant={confirming ? "danger" : "secondary"} size="sm" onClick={handleDelete} onBlur={() => setConfirming(false)}>
              {confirming ? t("settings.confirmDelete") : t("settings.deleteLocalData")}
            </Button>
          )}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wide">
          {t("settings.registryTitle")}
        </h2>
        <div className="border border-gray-800 rounded-xl p-4 space-y-2">
          <p className={`font-medium ${eligibilityDb.entries.length > 0 ? "text-white" : "text-amber-300"}`}>
            {eligibilityDb.entries.length > 0
              ? t("settings.registryInstalled")
              : t("settings.registryMissing")}
          </p>
          <p className="text-xs text-gray-400">
            {t("settings.registryEntries", { n: eligibilityDb.entries.length })}
            {" · "}
            {t("settings.registryVersion", { version: eligibilityDb.version })}
          </p>
          <p className="text-xs text-gray-400">{t("settings.registrySource", { source: eligibilityDb.source })}</p>
          <p className="text-xs text-gray-400">{t("settings.registryLastSynced", { when: syncedLabel })}</p>
          {registryStatus?.offline && (
            <p className="text-xs text-amber-400">{t("settings.registryOffline")}</p>
          )}
          <Button
            variant="secondary"
            size="sm"
            disabled={registrySyncing}
            onClick={() => { void refreshRegistry(); }}
          >
            {registrySyncing ? t("settings.registryRefreshing") : t("settings.registryRefresh")}
          </Button>

          <div className="pt-3 mt-3 border-t border-gray-800 space-y-2">
            <p className="font-medium text-white">{t("settings.registryImportTitle")}</p>
            <p className="text-xs text-gray-400">{t("settings.registryImportDesc")}</p>
            <button
              type="button"
              disabled={importing}
              onClick={() => document.getElementById("registry-file-input")?.click()}
              className="rounded-xl font-medium transition-colors disabled:opacity-50 disabled:pointer-events-none bg-gray-800 text-brand-400 border border-gray-700 hover:bg-gray-700 active:bg-gray-600 px-3 py-1.5 text-sm"
            >
              {importing ? t("settings.registryImporting") : t("settings.registryImport")}
            </button>
            <input
              id="registry-file-input"
              type="file"
              accept=".json,application/json"
              className="sr-only"
              disabled={importing}
              aria-label={t("settings.registryImport")}
              onChange={handleRegistryFile}
            />
            {importNote && (
              <p
                role="status"
                aria-live="polite"
                className={`text-xs ${importNote.tone === "ok" ? "text-green-400" : "text-red-400"}`}
              >
                {importNote.text}
              </p>
            )}
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wide">{t("settings.about")}</h2>
        <div className="border border-gray-800 rounded-xl p-4 text-sm text-gray-300 space-y-2">
          <p><Trans i18nKey="settings.aboutText"><strong>Can Return?</strong> helps you check if a drink container carries a 10-cent deposit under Singapore's Beverage Container Return Scheme (BCRS).</Trans></p>
          <p>{t("settings.notAffiliated")}</p>
          <p className="text-xs text-gray-400">{t("settings.version", { version: "0.1.0" })}</p>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wide">{t("settings.bcrsInfo")}</h2>
        <div className="border border-gray-800 rounded-xl p-4 text-sm text-gray-300 space-y-2">
          <p><Trans i18nKey="settings.bcrsInfoText1">From <strong>1 April 2026</strong>, beverage producers in Singapore must register eligible containers (plastic — PET, HDPE, PP — and metal — aluminium, steel; 150ml–3L) with a Deposit Mark.</Trans></p>
          <p>{t("settings.bcrsInfoText2")}</p>
          <p><strong>{t("settings.transitionPeriod")}</strong> {t("settings.transitionPeriodText")}</p>
        </div>
      </section>
    </div>
  );
}
