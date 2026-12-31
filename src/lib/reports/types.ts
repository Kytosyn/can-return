export type ReportIssueType =
  | "full"
  | "broken"
  | "offline"
  | "damaged"
  | "slow"
  | "other";

export interface RvmReport {
  id: string;
  rvmId: string;
  issue: ReportIssueType;
  description?: string;
  createdAt: string;
}

export interface ReportSubmission {
  rvmId: string;
  issue: ReportIssueType;
  description?: string;
}

export type ShareBlockReason = "not-opted-in" | "not-confirmed" | "not-found";

export type ShareResult =
  | { status: "shared"; report: RvmReport }
  | { status: "blocked"; reason: ShareBlockReason }
  | { status: "error"; reason: "network" | "rate-limited" | "rejected" | "server"; httpStatus?: number };

export const MAX_DESCRIPTION_LEN = 200;

export const ISSUE_LABELS: Record<ReportIssueType, { label: string; icon: string; color: string }> = {
  full: { label: "Machine Full", icon: "🔴", color: "#ef4444" },
  broken: { label: "Broken / Not Working", icon: "🔧", color: "#f59e0b" },
  offline: { label: "Offline / Unplugged", icon: "⚡", color: "#6b7280" },
  damaged: { label: "Damaged / Dirty", icon: "⚠️", color: "#f59e0b" },
  slow: { label: "Slow / Jammed", icon: "🐌", color: "#f59e0b" },
  other: { label: "Other Issue", icon: "📝", color: "#6b7280" },
};
