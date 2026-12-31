import { get, set } from "idb-keyval";
import type { RvmReport, ReportSubmission, ReportIssueType, ShareResult } from "./types";
import { MAX_DESCRIPTION_LEN } from "./types";
import { isReportUploadEnabled } from "./consent";

const REPORTS_KEY = "bcrs:rvm-reports";
const API_BASE = "/api/reports";
const SYNC_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

let lastSync = 0;

function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/**
 * Load all reports from local storage.
 */
export async function loadLocalReports(): Promise<RvmReport[]> {
  return (await get<RvmReport[]>(REPORTS_KEY)) ?? [];
}

/**
 * Save reports to local storage.
 */
async function saveLocalReports(reports: RvmReport[]): Promise<void> {
  await set(REPORTS_KEY, reports);
}

/**
 * Submit a new report. Saved on this device only — never uploaded here.
 * Sharing to the public board is a separate, explicit step: `shareReport()`.
 */
export async function submitReport(submission: ReportSubmission): Promise<RvmReport> {
  const description = submission.description?.trim().slice(0, MAX_DESCRIPTION_LEN);
  const report: RvmReport = {
    id: generateId(),
    rvmId: submission.rvmId,
    issue: submission.issue,
    ...(description ? { description } : {}),
    createdAt: new Date().toISOString(),
  };

  const reports = await loadLocalReports();
  reports.unshift(report);
  await saveLocalReports(reports);

  return report;
}

/**
 * Send one locally saved report to the public reports API.
 *
 * This is the ONLY code path that POSTs to /api/reports. It runs only when
 * both conditions hold:
 *   1. the user opted in (Settings → Share reports; default OFF), and
 *   2. `confirmed: true` — the user tapped the send button for this report.
 * Otherwise it returns { status: "blocked" } without any network request.
 *
 * Only rvmId, issue and the optional description are sent; the server
 * assigns id and createdAt.
 */
export async function shareReport(reportId: string, options: { confirmed: boolean }): Promise<ShareResult> {
  if (options?.confirmed !== true) {
    return { status: "blocked", reason: "not-confirmed" };
  }
  if (!(await isReportUploadEnabled())) {
    return { status: "blocked", reason: "not-opted-in" };
  }

  const reports = await loadLocalReports();
  const local = reports.find((r) => r.id === reportId);
  if (!local) {
    return { status: "blocked", reason: "not-found" };
  }

  const payload: ReportSubmission = {
    rvmId: local.rvmId,
    issue: local.issue,
    ...(local.description ? { description: local.description.slice(0, MAX_DESCRIPTION_LEN) } : {}),
  };

  let res: Response;
  try {
    res = await fetch(API_BASE, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    return { status: "error", reason: "network" };
  }

  if (!res.ok) {
    return {
      status: "error",
      reason: res.status === 429 ? "rate-limited" : res.status >= 500 ? "server" : "rejected",
      httpStatus: res.status,
    };
  }

  let saved: RvmReport | null = null;
  try {
    saved = (await res.json()) as RvmReport;
  } catch {
    saved = null;
  }
  if (!saved || typeof saved.id !== "string") {
    return { status: "error", reason: "server" };
  }

  // Adopt the server id/createdAt for the local copy so a later GET merge
  // (syncReportsFromApi) recognises it instead of duplicating it.
  const updated = reports.map((r) =>
    r.id === reportId ? { ...r, id: saved.id, createdAt: saved.createdAt } : r,
  );
  await saveLocalReports(updated);

  return { status: "shared", report: saved };
}

/**
 * Get reports for a specific RVM.
 */
export async function getReportsForRvm(rvmId: string): Promise<RvmReport[]> {
  const reports = await loadLocalReports();
  return reports.filter((r) => r.rvmId === rvmId);
}

/**
 * Get the most recent/severe report for each RVM.
 * Returns a map of rvmId → report summary.
 */
export async function getRvmReportSummary(): Promise<Map<string, { count: number; topIssue: ReportIssueType; latest: string }>> {
  const reports = await loadLocalReports();
  const summary = new Map<string, { count: number; topIssue: ReportIssueType; latest: string }>();

  for (const report of reports) {
    const existing = summary.get(report.rvmId);
    if (!existing || new Date(report.createdAt) > new Date(existing.latest)) {
      summary.set(report.rvmId, {
        count: (existing?.count ?? 0) + 1,
        topIssue: report.issue,
        latest: report.createdAt,
      });
    } else {
      existing.count++;
    }
  }

  return summary;
}

/**
 * Fetch community reports from the API and merge with local.
 * Download only — no user data is sent. Skips if synced recently.
 */
export async function syncReportsFromApi(): Promise<void> {
  const now = Date.now();
  if (now - lastSync < SYNC_INTERVAL_MS) return;

  try {
    const res = await fetch(API_BASE);
    if (!res.ok) return;
    const remote: RvmReport[] = await res.json();
    if (!Array.isArray(remote)) return;

    const local = await loadLocalReports();
    const localIds = new Set(local.map((r) => r.id));

    // Merge remote reports we don't have locally
    const merged = [...local];
    for (const r of remote) {
      if (r && typeof r.id === "string" && !localIds.has(r.id)) {
        merged.push(r);
      }
    }

    // Sort by newest first, keep last 500
    merged.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    merged.length = Math.min(merged.length, 500);

    await saveLocalReports(merged);
    lastSync = now;
  } catch {
    // Offline — use local data
  }
}

/**
 * Clear all local reports.
 */
export async function clearReports(): Promise<void> {
  await set(REPORTS_KEY, []);
}
