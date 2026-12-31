import { useEffect, useState } from "react";
import { useTranslation, Trans } from "react-i18next";
import { shareReport, submitReport } from "../../lib/reports/service";
import { isReportUploadEnabled } from "../../lib/reports/consent";
import { ISSUE_LABELS, MAX_DESCRIPTION_LEN, type ReportIssueType, type RvmReport } from "../../lib/reports/types";
import { Button } from "../ui/Button";

interface Props {
  rvmId: string;
  rvmName: string;
  onSubmitted?: () => void;
  onCancel?: () => void;
}

type ShareErrorKey = "reports.form.errorBlocked" | "reports.form.errorRateLimited" | "reports.form.errorNetwork";

/**
 * Report form. Submitting always saves the report locally on the device.
 * Sending it to the public reports API is a separate, opt-in step:
 * the user must have turned on Settings → Share reports and must tap
 * "Send anonymously" on the saved report. Nothing is uploaded silently.
 */
export function ReportForm({ rvmId, rvmName, onSubmitted, onCancel }: Props) {
  const { t } = useTranslation();
  const [selectedIssue, setSelectedIssue] = useState<ReportIssueType | null>(null);
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [savedReport, setSavedReport] = useState<RvmReport | null>(null);
  const [uploadEnabled, setUploadEnabled] = useState<boolean | null>(null);
  const [sharing, setSharing] = useState(false);
  const [shared, setShared] = useState(false);
  const [shareError, setShareError] = useState<ShareErrorKey | null>(null);

  useEffect(() => {
    let cancelled = false;
    isReportUploadEnabled()
      .then((on) => { if (!cancelled) setUploadEnabled(on); })
      .catch(() => { if (!cancelled) setUploadEnabled(false); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!shared) return;
    const timer = setTimeout(() => onSubmitted?.(), 1800);
    return () => clearTimeout(timer);
  }, [shared, onSubmitted]);

  const handleSubmit = async () => {
    if (!selectedIssue) return;
    setSubmitting(true);
    try {
      const report = await submitReport({
        rvmId,
        issue: selectedIssue,
        description: description.trim() || undefined,
      });
      setSavedReport(report);
    } catch {
      // Failed silently
    }
    setSubmitting(false);
  };

  const handleShare = async () => {
    if (!savedReport || sharing) return;
    setSharing(true);
    setShareError(null);
    const result = await shareReport(savedReport.id, { confirmed: true });
    if (result.status === "shared") {
      setShared(true);
    } else if (result.status === "blocked") {
      setShareError("reports.form.errorBlocked");
    } else if (result.reason === "rate-limited") {
      setShareError("reports.form.errorRateLimited");
    } else {
      setShareError("reports.form.errorNetwork");
    }
    setSharing(false);
  };

  // ---- Saved / share confirmation panel ----
  if (savedReport) {
    if (shared) {
      return (
        <div className="bg-gray-800 rounded-xl p-4 text-center">
          <span className="text-3xl block mb-2">✅</span>
          <p className="text-white font-medium">{t("reports.form.sharedTitle")}</p>
          <p className="text-xs text-gray-400 mt-1">{t("reports.form.sharedBody")}</p>
        </div>
      );
    }

    return (
      <div className="bg-gray-800 rounded-xl p-4 space-y-3">
        <div>
          <p className="text-white font-medium text-sm">{t("reports.form.savedTitle")}</p>
          <p className="text-xs text-gray-400">{rvmName}</p>
        </div>

        {uploadEnabled === true ? (
          <>
            <p className="text-xs text-gray-300 leading-relaxed">
              {t("reports.form.shareConsent", { max: MAX_DESCRIPTION_LEN })}
            </p>
            {shareError && <p className="text-xs text-red-400">{t(shareError)}</p>}
            <div className="flex gap-2">
              <Button
                onClick={handleShare}
                disabled={sharing}
                size="sm"
                className="flex-1"
              >
                {sharing ? t("reports.form.sending") : t("reports.form.sendAnonymously")}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => onSubmitted?.()}>
                {t("reports.form.keepOnDevice")}
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-xs text-gray-300 leading-relaxed">
              <Trans i18nKey="reports.form.savedLocalOnly">
                Saved on this device only — nothing was uploaded. To share reports with other users, turn on
                <span className="text-gray-100"> Settings → Share reports</span>.
              </Trans>
            </p>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" className="flex-1" onClick={() => onSubmitted?.()}>
                {t("reports.form.done")}
              </Button>
            </div>
          </>
        )}
      </div>
    );
  }

  // ---- Edit form ----
  return (
    <div className="bg-gray-800 rounded-xl p-4 space-y-3">
      <div>
        <p className="text-white font-medium text-sm mb-1">{t("reports.form.title")}</p>
        <p className="text-xs text-gray-400">{rvmName}</p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {(Object.entries(ISSUE_LABELS) as [ReportIssueType, typeof ISSUE_LABELS[ReportIssueType]][]).map(([key, val]) => (
          <button
            key={key}
            onClick={() => setSelectedIssue(key)}
            className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-colors border ${
              selectedIssue === key
                ? "bg-gray-600 border-gray-500 text-white"
                : "bg-gray-900 border-gray-700 text-gray-300 active:bg-gray-700"
            }`}
          >
            <span>{val.icon}</span>
            {t(`reports.issue.${key}`)}
          </button>
        ))}
      </div>

      <textarea
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder={t("reports.form.detailsPlaceholder")}
        rows={2}
        maxLength={MAX_DESCRIPTION_LEN}
        className="w-full px-3 py-2 bg-gray-900 border border-gray-700 text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 placeholder:text-gray-500 resize-none"
      />

      <div className="flex gap-2">
        <Button
          onClick={handleSubmit}
          disabled={!selectedIssue || submitting}
          size="sm"
          className="flex-1"
        >
          {submitting ? t("reports.form.submitting") : t("reports.form.submit")}
        </Button>
        {onCancel && (
          <Button size="sm" variant="ghost" onClick={onCancel}>
            {t("reports.form.cancel")}
          </Button>
        )}
      </div>

      <p className="text-xs text-gray-500">
        {t("reports.form.footnote")}
      </p>
    </div>
  );
}
