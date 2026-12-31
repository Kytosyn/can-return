import { useEffect, useState } from "react";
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

/**
 * Report form. Submitting always saves the report locally on the device.
 * Sending it to the public reports API is a separate, opt-in step:
 * the user must have turned on Settings → Share reports and must tap
 * "Send anonymously" on the saved report. Nothing is uploaded silently.
 */
export function ReportForm({ rvmId, rvmName, onSubmitted, onCancel }: Props) {
  const [selectedIssue, setSelectedIssue] = useState<ReportIssueType | null>(null);
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [savedReport, setSavedReport] = useState<RvmReport | null>(null);
  const [uploadEnabled, setUploadEnabled] = useState<boolean | null>(null);
  const [sharing, setSharing] = useState(false);
  const [shared, setShared] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);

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
      setShareError("Sharing is off, so nothing was sent. You can turn it on in Settings → Share reports.");
    } else if (result.reason === "rate-limited") {
      setShareError("Too many reports right now. Try again in a few minutes — this report stays on your device.");
    } else {
      setShareError("Could not reach the server. Nothing was lost — this report stays on your device.");
    }
    setSharing(false);
  };

  // ---- Saved / share confirmation panel ----
  if (savedReport) {
    if (shared) {
      return (
        <div className="bg-gray-800 rounded-xl p-4 text-center">
          <span className="text-3xl block mb-2">✅</span>
          <p className="text-white font-medium">Report shared anonymously</p>
          <p className="text-xs text-gray-400 mt-1">Other users will see this alert. Thank you.</p>
        </div>
      );
    }

    return (
      <div className="bg-gray-800 rounded-xl p-4 space-y-3">
        <div>
          <p className="text-white font-medium text-sm">Report saved on this device</p>
          <p className="text-xs text-gray-400">{rvmName}</p>
        </div>

        {uploadEnabled === true ? (
          <>
            <p className="text-xs text-gray-300 leading-relaxed">
              Share this report anonymously with other users? Sends the machine ID, issue type and any text you
              entered (up to {MAX_DESCRIPTION_LEN} characters) to the app's own server. No account, name or device
              ID is attached, and it is removed after 7 days.
            </p>
            {shareError && <p className="text-xs text-red-400">{shareError}</p>}
            <div className="flex gap-2">
              <Button
                onClick={handleShare}
                disabled={sharing}
                size="sm"
                className="flex-1"
              >
                {sharing ? "Sending…" : "Send anonymously"}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => onSubmitted?.()}>
                Keep on device
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-xs text-gray-300 leading-relaxed">
              Saved on this device only — nothing was uploaded. To share reports with other users, turn on
              <span className="text-gray-100"> Settings → Share reports</span>.
            </p>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" className="flex-1" onClick={() => onSubmitted?.()}>
                Done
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
        <p className="text-white font-medium text-sm mb-1">Report an issue</p>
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
            {val.label}
          </button>
        ))}
      </div>

      <textarea
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="Additional details (optional)"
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
          {submitting ? "Submitting…" : "Submit Report"}
        </Button>
        {onCancel && (
          <Button size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>

      <p className="text-xs text-gray-500">
        Reports are saved on your device. They are only sent to the public board if you turn on Share reports
        in Settings and confirm the send.
      </p>
    </div>
  );
}
