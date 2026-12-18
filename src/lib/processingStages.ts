import { jobPhase } from "./format";
import { isMediaOnlyImportJobSet } from "./mediaOnlyImport";
import type { Job, JobListItem, JobState } from "../types";

export type ProcessingStageId =
  | "preparing"
  | "preview"
  | "listening"
  | "story"
  | "moments"
  | "editing"
  | "rendering"
  | "approval";

export type StageStatus =
  | "pending"
  | "active"
  | "complete"
  | "failed"
  | "cancelled"
  | "blocked"
  | "skipped";

export type ProcessingTone =
  | "running"
  | "queued"
  | "paused"
  | "failed"
  | "cancelled"
  | "blocked"
  | "complete"
  | "live"
  | "recovery";

export interface ProcessingStage {
  id: ProcessingStageId;
  label: string;
  status: StageStatus;
  jobTypes: readonly string[];
}

export interface ProjectProcessingSummary {
  projectId: string;
  projectName: string;
  fileName: string;
  active: boolean;
  percent: number | null;
  elapsedMs: number | null;
  etaMs: number | null;
  stageLabel: string;
  statusLabel: string;
  tone: ProcessingTone;
  jobs: JobListItem[];
  stages: ProcessingStage[];
  error: string | null;
  /** True when Tippy Guard blocked admission and no provider work is running. */
  blockedByGuard: boolean;
}

export interface SummarizeOptions {
  guardBlocked?: boolean;
  guardReason?: string | null;
}

const STAGE_DEFS: ReadonlyArray<{
  id: ProcessingStageId;
  label: string;
  jobTypes: readonly string[];
}> = [
  {
    id: "preparing",
    label: "Importing your recording",
    jobTypes: ["probe_media", "create_thumbnail"],
  },
  {
    id: "preview",
    label: "Preparing preview",
    jobTypes: ["create_proxy", "create_preview_window"],
  },
  {
    id: "listening",
    label: "Listening to your content",
    jobTypes: ["extract_audio", "detect_silence"],
  },
  {
    id: "story",
    label: "Understanding the story",
    jobTypes: ["transcribe_media", "canonical_vod_job"],
  },
  {
    id: "moments",
    label: "Finding your best moments",
    jobTypes: ["detect_scenes", "scout_moments", "canonical_vod_job"],
  },
  {
    id: "editing",
    label: "Editing your highlights",
    jobTypes: ["create_short", "refresh_short"],
  },
  {
    id: "rendering",
    label: "Creating your videos",
    jobTypes: ["export_short", "create_export", "package_content"],
  },
  {
    id: "approval",
    label: "Preparing for approval",
    jobTypes: ["qa_content"],
  },
];

const ACTIVE_STATES: readonly JobState[] = [
  "queued",
  "planning",
  "ready",
  "running",
  "waiting_for_dependency",
  "waiting_for_tool",
  "waiting_for_user",
  "retrying",
];

export function isJobActive(state: JobState): boolean {
  return ACTIVE_STATES.includes(state);
}

export function isJobTerminal(state: JobState): boolean {
  return state === "completed" || state === "failed" || state === "cancelled";
}

type StageJob = Pick<Job, "type" | "state"> & { startedAt?: string | null };

function stageStatus(jobs: StageJob[], blockedByGuard = false): StageStatus {
  if (jobs.length === 0) {
    return "skipped";
  }
  if (jobs.some((job) => job.state === "failed")) {
    return "failed";
  }
  if (jobs.every((job) => job.state === "completed")) {
    return "complete";
  }
  if (jobs.some((job) => job.state === "running" || job.state === "retrying")) {
    return "active";
  }
  if (jobs.some((job) => isJobActive(job.state) || job.state === "paused")) {
    return "active";
  }
  if (jobs.some((job) => job.state === "cancelled") && jobs.every((job) => isJobTerminal(job.state))) {
    // Never-started cancelled jobs are not provider failures.
    const anyStarted = jobs.some(
      (job) => job.state === "cancelled" && Boolean(job.startedAt),
    );
    if (blockedByGuard && !anyStarted) {
      return "blocked";
    }
    return "cancelled";
  }
  if (blockedByGuard && jobs.every((job) => job.state === "completed" || isJobTerminal(job.state))) {
    return "blocked";
  }
  return "pending";
}

export function buildStagesFromJobs(
  jobs: StageJob[],
  options?: { blockedByGuard?: boolean },
): ProcessingStage[] {
  const blockedByGuard = Boolean(options?.blockedByGuard);
  return STAGE_DEFS.map((def) => {
    const matched = jobs.filter((job) => def.jobTypes.includes(job.type));
    return {
      id: def.id,
      label: def.label,
      status: stageStatus(matched, blockedByGuard),
      jobTypes: def.jobTypes,
    };
  }).filter((stage) => stage.status !== "skipped");
}

export function stageStatusLabel(status: StageStatus): string {
  switch (status) {
    case "complete":
      return "Complete";
    case "active":
      return "Processing";
    case "failed":
      return "Failed";
    case "cancelled":
      return "Cancelled";
    case "blocked":
      return "Blocked by resource protection";
    case "pending":
      return "Waiting";
    default:
      return "Waiting";
  }
}

/** Accurate processing headline — never "thinking" when work already stopped. */
export function processingHeadline(tone: ProcessingTone): string {
  switch (tone) {
    case "failed":
      return "Processing failed";
    case "cancelled":
      return "Processing stopped";
    case "blocked":
      return "Blocked by resource protection";
    case "paused":
    case "recovery":
      return "Processing paused";
    case "complete":
      return "Processing complete";
    case "queued":
      return "Preparing…";
    default:
      return "Analyzing your recording";
  }
}

/** Badge for the progress meta row. */
export function processingStatusBadge(tone: ProcessingTone, percent: number | null): string {
  if (percent != null && (tone === "running" || tone === "queued")) {
    return `${percent}%`;
  }
  switch (tone) {
    case "queued":
      return "Preparing";
    case "running":
      return "Analyzing";
    case "paused":
    case "recovery":
      return "Paused";
    case "cancelled":
      return "Cancelled";
    case "blocked":
      return "Blocked by resource protection";
    case "failed":
      return "Failed";
    case "complete":
      return "Completed";
    default:
      return "Analyzing";
  }
}

/** Continue in Background only when work is active or resumable. */
export function canContinueInBackground(summary: ProjectProcessingSummary | null): boolean {
  if (!summary) return false;
  if (summary.active) return true;
  if (summary.tone === "paused" || summary.tone === "recovery") return true;
  return false;
}

export function aggregateProgress(jobs: Array<Pick<Job, "progress" | "state">>): number | null {
  const active = jobs.filter((job) => isJobActive(job.state) || job.state === "paused");
  if (active.length === 0) {
    const terminals = jobs.filter((job) => isJobTerminal(job.state));
    if (terminals.length === 0) {
      return null;
    }
    if (terminals.every((job) => job.state === "completed")) {
      return 100;
    }
    return null;
  }
  const measurable = active.filter((job) => Number.isFinite(job.progress) && job.progress > 0);
  if (measurable.length === 0) {
    return null;
  }
  const avg = measurable.reduce((sum, job) => sum + Math.min(1, Math.max(0, job.progress)), 0) / measurable.length;
  return Math.round(avg * 100);
}

export function computeElapsedMs(
  jobs: Array<{ startedAt?: string | null; createdAt?: string | null; state: JobState }>,
  nowMs = Date.now(),
): number | null {
  const watched = jobs.filter(
    (job) => isJobActive(job.state) || job.state === "paused",
  );
  const stamps = watched
    .map((job) => job.startedAt ?? job.createdAt ?? null)
    .filter((value): value is string => Boolean(value))
    .map((value) => Date.parse(value))
    .filter((value) => Number.isFinite(value));
  if (stamps.length === 0) return null;
  return Math.max(0, nowMs - Math.min(...stamps));
}

/** ETA only when progress and elapsed are both trustworthy. Never invent. */
export function estimateEtaMs(progressRatio: number | null, elapsedMs: number | null): number | null {
  if (progressRatio === null || elapsedMs === null) return null;
  if (progressRatio < 0.08 || elapsedMs < 30_000) return null;
  if (progressRatio >= 1) return 0;
  return Math.round((elapsedMs * (1 - progressRatio)) / progressRatio);
}

export function formatElapsedLabel(elapsedMs: number | null): string | null {
  if (elapsedMs === null) return null;
  const totalSec = Math.floor(elapsedMs / 1000);
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const rem = minutes % 60;
    return `${hours}h ${rem}m`;
  }
  if (minutes > 0) return `${minutes}m ${seconds.toString().padStart(2, "0")}s`;
  return `${seconds}s`;
}

export function activityStatusLabel(jobs: JobListItem[]): string {
  if (jobs.some((job) => job.state === "failed")) {
    return "Retry with a clear error message";
  }
  if (jobs.some((job) => job.state === "cancelled") && !jobs.some((job) => isJobActive(job.state))) {
    return "Processing stopped";
  }
  if (jobs.some((job) => job.state === "paused")) {
    return "Paused — waiting for you";
  }
  if (jobs.some((job) => job.state === "waiting_for_user")) {
    return "Recovery — waiting for you";
  }
  if (jobs.length > 0 && jobs.every((job) => job.state === "completed")) {
    if (isMediaOnlyImportJobSet(jobs.map((job) => ({ type: job.jobType })))) {
      return "Editor ready";
    }
    return "Highlights ready for review";
  }
  if (jobs.some((job) => ["create_export", "export_short", "package_content"].includes(job.jobType) && isJobActive(job.state))) {
    return "Creating finished videos";
  }
  if (jobs.some((job) => ["create_short", "refresh_short"].includes(job.jobType) && isJobActive(job.state))) {
    return "Preparing clips and captions";
  }
  if (jobs.some((job) => ["transcribe_media", "scout_moments", "detect_scenes", "canonical_vod_job"].includes(job.jobType) && isJobActive(job.state))) {
    return "Tippy is finding highlights";
  }
  if (jobs.some((job) => job.jobType === "create_thumbnail" && (job.state === "running" || job.state === "retrying"))) {
    return "Creating thumbnail";
  }
  if (jobs.some((job) => job.jobType === "probe_media" && (job.state === "running" || job.state === "retrying"))) {
    return "Reading media metadata";
  }
  if (jobs.some((job) => ["create_proxy", "create_preview_window"].includes(job.jobType) && (job.state === "running" || job.state === "retrying"))) {
    return "Preparing preview";
  }
  if (jobs.some((job) => ["probe_media", "create_thumbnail"].includes(job.jobType) && (job.state === "queued" || job.state === "ready" || job.state === "planning"))) {
    return "Starting import";
  }
  if (jobs.some((job) => job.state === "queued" || job.state === "ready" || job.state === "planning")) {
    return "Waiting to process";
  }
  if (jobs.some((job) => job.state === "running" || job.state === "retrying")) {
    return "Tippy is finding highlights";
  }
  return "Processing content";
}

export function summarizeProjectJobs(
  projectId: string,
  projectName: string,
  fileName: string,
  jobs: JobListItem[],
  detailJobs?: Job[],
  options?: SummarizeOptions,
): ProjectProcessingSummary {
  const projectJobs = jobs.filter((job) => job.projectId === projectId);
  const stageSource =
    detailJobs?.map((job) => ({
      type: job.type,
      state: job.state,
      progress: job.progress,
      startedAt: job.startedAt,
    })) ??
    projectJobs.map((job) => ({
      type: job.jobType,
      state: job.state,
      progress: job.progress,
      startedAt: null as string | null,
    }));
  const activeJobs = projectJobs.filter((job) => isJobActive(job.state) || job.state === "paused");
  const failed = projectJobs.find((job) => job.state === "failed");
  const cancelledIdle =
    projectJobs.some((job) => job.state === "cancelled") && activeJobs.length === 0 && !failed;
  const blockedByGuard = Boolean(options?.guardBlocked) && activeJobs.length === 0 && !failed;
  const stages = buildStagesFromJobs(stageSource, { blockedByGuard });
  const percent = aggregateProgress(stageSource);
  const detailForElapsed =
    detailJobs?.map((job) => ({
      startedAt: job.startedAt,
      createdAt: job.createdAt,
      state: job.state,
      progress: job.progress,
    })) ??
    projectJobs.map((job) => ({
      startedAt: null,
      createdAt: null,
      state: job.state,
      progress: job.progress,
    }));
  const elapsedMs = computeElapsedMs(detailForElapsed);
  const progressRatio =
    percent === null ? null : Math.min(1, Math.max(0, percent / 100));
  const etaMs = estimateEtaMs(progressRatio, elapsedMs);
  const activeStage = stages.find((stage) => stage.status === "active");
  const complete = projectJobs.length > 0 && projectJobs.every((job) => job.state === "completed");
  let tone: ProcessingTone = "queued";
  if (failed) tone = "failed";
  else if (blockedByGuard) tone = "blocked";
  else if (cancelledIdle) tone = "cancelled";
  else if (projectJobs.some((job) => job.state === "waiting_for_user")) tone = "recovery";
  else if (projectJobs.some((job) => job.state === "paused")) tone = "paused";
  else if (complete) tone = "complete";
  else if (projectJobs.some((job) => job.state === "running" || job.state === "retrying")) tone = "running";
  else if (activeJobs.length > 0) tone = "queued";

  const guardError =
    blockedByGuard
      ? options?.guardReason?.trim() ||
        "Tippy Guard refused intensive processing (no Guard session authorization)."
      : null;

  return {
    projectId,
    projectName,
    fileName,
    // Failed/cancelled/blocked are history — never "active" for Tippy Activity (ED-028/030/031).
    active: activeJobs.length > 0,
    percent,
    elapsedMs,
    etaMs,
    stageLabel: activeStage?.label ?? activityStatusLabel(projectJobs),
    statusLabel:
      tone === "blocked"
        ? "Blocked by resource protection"
        : activityStatusLabel(projectJobs),
    tone,
    jobs: projectJobs,
    stages,
    error: failed?.error ?? guardError,
    blockedByGuard,
  };
}

const MEDIA_FOUNDATION_JOB_TYPES = new Set([
  "probe_media",
  "create_proxy",
  "create_thumbnail",
  "create_preview_window",
  "extract_audio",
]);

/** Media-only import jobs — Tippy Activity must open the project, not Highlights. */
export function isMediaFoundationJobSet(jobs: Array<{ jobType?: string; type?: string }>): boolean {
  if (jobs.length === 0) return false;
  return jobs.every((job) => {
    const type = job.jobType ?? job.type ?? "";
    return MEDIA_FOUNDATION_JOB_TYPES.has(type);
  });
}

export function groupActiveProjects(jobs: JobListItem[]): string[] {
  const ids: string[] = [];
  for (const job of jobs) {
    // Never treat failed/cancelled as Activity-active (ED-028/031). History only.
    if ((isJobActive(job.state) || job.state === "paused") && !ids.includes(job.projectId)) {
      ids.push(job.projectId);
    }
  }
  return ids;
}

/**
 * Pick the job Tippy Activity should surface.
 * Prefer the caller's current project. Never lead with failed/cancelled —
 * those must not show "Tippy is working on your content" (ED-028/031).
 */
export function leadActiveJob(
  jobs: JobListItem[],
  preferredProjectId?: string | null,
): JobListItem | null {
  if (jobs.length === 0) return null;
  const preferred = preferredProjectId
    ? jobs.filter((job) => job.projectId === preferredProjectId)
    : [];
  const pool = preferred.length > 0 ? preferred : jobs;
  const pick = (candidates: JobListItem[]): JobListItem | null =>
    candidates.find((job) => job.state === "running" || job.state === "retrying") ??
    candidates.find((job) => job.state === "paused") ??
    candidates.find((job) => isJobActive(job.state)) ??
    null;
  return pick(pool) ?? (preferred.length > 0 ? pick(jobs) : null);
}

export function phaseChip(state: JobState): string {
  return jobPhase(state);
}
