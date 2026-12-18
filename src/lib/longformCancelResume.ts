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

export function isCanonicalCheckpointJob(job: {
  type?: string;
  jobType?: string;
  state: string;
}): boolean {
  const jobType = job.type ?? job.jobType ?? "";
  return (
    jobType === "canonical_vod_job" &&
    (job.state === "cancelled" || job.state === "failed")
  );
}

/**
 * Canonical analysis that may Resume from a saved checkpoint.
 * Cancelled, failed, crash-settled, and restart-settled jobs all qualify when
 * completed windows exist. Crash markers do not hide Resume; Guard still
 * requires Safe Mode plus an explicit click. Missing checkpoints refuse.
 */
export function cancelledCanonicalIsResumable(input: {
  job: {
    type?: string;
    jobType?: string;
    state: string;
    message?: string | null;
    error?: string | null;
  };
  progress?: LongformCheckpointProgress | null;
}): boolean {
  const { job, progress } = input;
  if (!isCanonicalCheckpointJob(job)) {
    return false;
  }
  if (jobForbidsRestart(job)) {
    return false;
  }
  if (progress) {
    if (progress.status === "completed") {
      return false;
    }
    if (progress.lastCompletedIndex < 0) {
      return false;
    }
  } else if (job.state === "failed") {
    return false;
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
    return "Saved analysis ready to resume when Guard allows.";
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
