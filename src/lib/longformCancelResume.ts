import { jobForbidsRestart } from "./mediaRestartPolicy";
/** Snapshot of durable long-form checkpoint / stage (desktop↔engine). */
export interface LongformCheckpointProgress {
  lastCompletedIndex: number;
  windowCount: number;
  status: string;
  /** Intensive marker exitReason when present. */
  exitReason?: string | null;
}

export function isCrashExitReason(exitReason: string | null | undefined): boolean {
  if (!exitReason) return true;
  return exitReason !== "user-cancelled" && exitReason !== "paused";
}

export function isUserCancelledExitReason(
  exitReason: string | null | undefined,
): boolean {
  return exitReason === "user-cancelled";
}

/**
 * Cancelled canonical analysis that may Resume (not ED-031 forbid, not crash-only).
 * Crash markers without exitReason are not auto-resumable from this helper —
 * UI still offers Resume only when exitReason is user-cancelled or stage is cancelled
 * with a completed window index.
 */
export function cancelledCanonicalIsResumable(input: {
  job: {
    type: string;
    state: string;
    message?: string | null;
    error?: string | null;
  };
  progress?: LongformCheckpointProgress | null;
}): boolean {
  const { job, progress } = input;
  if (job.type !== "canonical_vod_job" || job.state !== "cancelled") {
    return false;
  }
  if (jobForbidsRestart(job)) {
    return false;
  }
  if (progress) {
    if (isCrashExitReason(progress.exitReason) && progress.status !== "cancelled") {
      return false;
    }
    if (progress.lastCompletedIndex < 0 && progress.windowCount <= 0) {
      return false;
    }
  }
  return true;
}

export function nextResumeWindowIndex(lastCompletedIndex: number): number {
  return Math.max(0, Math.floor(lastCompletedIndex) + 1);
}

export function formatCancelledResumeProgress(
  progress: LongformCheckpointProgress | null | undefined,
): string {
  if (!progress || progress.windowCount <= 0) {
    return "Cancelled analysis ready to resume when Guard allows.";
  }
  const last = Math.max(-1, Math.floor(progress.lastCompletedIndex));
  const total = Math.max(1, Math.floor(progress.windowCount));
  const completed = last >= 0 ? last + 1 : 0;
  const remaining = Math.max(0, total - completed);
  const next = nextResumeWindowIndex(last);
  if (completed <= 0) {
    return `0/${total} windows complete · resume from window ${next}`;
  }
  const doneRange =
    completed === 1 ? "Window 0" : `Windows 0–${last}`;
  return `${doneRange} complete (${completed}/${total}) · ${remaining} remaining · resume window ${next}`;
}

export function formatResumeAnalysisLabel(
  progress: LongformCheckpointProgress | null | undefined,
): string {
  if (!progress || progress.lastCompletedIndex < 0) {
    return "Resume Analysis";
  }
  return `Resume Analysis (window ${nextResumeWindowIndex(progress.lastCompletedIndex)})`;
}
