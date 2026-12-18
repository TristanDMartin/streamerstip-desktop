import { TippyMascot } from "./TippyMascot";
import {
  formatElapsedLabel,
  groupActiveProjects,
  isMediaFoundationJobSet,
  leadActiveJob,
  summarizeProjectJobs,
} from "../lib/processingStages";
import type { EmergencyPauseState, TippyGuardSnapshot } from "../lib/tippyGuard";
import type { JobListItem, ProjectCard } from "../types";

interface TippyActivityCenterProps {
  jobs: JobListItem[];
  projects: ProjectCard[];
  /** Current editor/project selection — keeps Activity on the video the user just imported. */
  preferredProjectId?: string | null;
  collapsed: boolean;
  guard?: TippyGuardSnapshot | null;
  emergency?: EmergencyPauseState | null;
  onViewProgress: (projectId: string) => void;
  onOpenProject?: (projectId: string) => void;
  /** Resume cancelled long-form from the project surface (no View Progress first). */
  onResumeAnalysis?: (projectId: string) => void;
  onOpenQueue: () => void;
  onOpenGuard?: () => void;
  onAskTippy?: () => void;
  onReviewHighlights?: () => void;
}

function protectionLabel(guard: TippyGuardSnapshot | null | undefined): string | null {
  if (!guard?.backendGuardActive) return null;
  return "Protection verified";
}

export function TippyActivityCenter({
  jobs,
  projects,
  preferredProjectId = null,
  collapsed,
  guard = null,
  emergency = null,
  onViewProgress,
  onOpenProject,
  onResumeAnalysis,
  onOpenQueue,
  onOpenGuard,
  onAskTippy,
  onReviewHighlights,
}: TippyActivityCenterProps) {
  const activeIds = groupActiveProjects(jobs);
  const showEmergency = Boolean(emergency?.visible);
  // Failed/cancelled never enter activeIds — Activity stays idle unless real work
  // or a just-completed preferred project should surface (ED-028/031).
  let lead = leadActiveJob(
    jobs.filter((job) => activeIds.includes(job.projectId)),
    preferredProjectId,
  );
  if (preferredProjectId && !lead) {
    const preferredJobs = jobs.filter((job) => job.projectId === preferredProjectId);
    const preferredComplete =
      preferredJobs.length > 0 && preferredJobs.every((job) => job.state === "completed");
    if (preferredComplete) {
      lead = preferredJobs[preferredJobs.length - 1] ?? null;
    }
  }
  const project = lead ? projects.find((item) => item.projectId === lead.projectId) : null;
  const summary = lead
    ? summarizeProjectJobs(
        lead.projectId,
        project?.name ?? lead.projectName,
        lead.projectName,
        jobs,
      )
    : null;
  const queueCount = Math.max(0, activeIds.length - (summary ? 1 : 0));
  const idleOnly = activeIds.length === 0 && !showEmergency;
  const isComplete = summary?.tone === "complete";
  const mediaOnlyComplete = Boolean(
    isComplete && summary && isMediaFoundationJobSet(summary.jobs),
  );
  const mood =
    showEmergency || summary?.tone === "failed"
      ? "error"
      : isComplete
        ? "done"
        : idleOnly
          ? "idle"
          : "thinking";
  const protection = protectionLabel(guard);
  const title = showEmergency
    ? "Tippy paused to protect this PC"
    : mediaOnlyComplete
      ? "Your recording is ready."
      : isComplete
        ? "Your highlights are ready."
        : idleOnly
          ? "Tippy is ready"
          : "Tippy is working on your content";
  const preferredJobs = preferredProjectId
    ? jobs.filter((job) => job.projectId === preferredProjectId)
    : [];
  const preferredCancelledCanonical = preferredJobs.find(
    (job) =>
      (job.state === "cancelled" || job.state === "failed") &&
      job.jobType === "canonical_vod_job",
  );
  const preferredHasStop =
    preferredJobs.some((job) => job.state === "failed" || job.state === "cancelled") &&
    !preferredJobs.some((job) => job.state !== "failed" && job.state !== "cancelled" && job.state !== "completed");
  const statusLine = showEmergency
    ? emergency?.issue || "Work stays paused until you resume"
    : summary
      ? summary.projectName
      : preferredCancelledCanonical
        ? "Analysis stopped — Resume Analysis on the project"
        : preferredHasStop
          ? "Processing stopped — no active workload"
          : "No active projects";

  function openLeadActivity() {
    if (!summary) {
      onAskTippy?.();
      return;
    }
    if (mediaOnlyComplete) {
      (onOpenProject ?? onViewProgress)(summary.projectId);
      return;
    }
    if (isComplete && onReviewHighlights) {
      onReviewHighlights();
      return;
    }
    onViewProgress(summary.projectId);
  }

  if (collapsed) {
    return (
      <button
        type="button"
        className="tippy-activity tippy-activity-compact"
        title={title}
        data-testid="tippy-activity-compact"
        onClick={() => {
          if (showEmergency && onOpenGuard) onOpenGuard();
          else openLeadActivity();
        }}
      >
        <TippyMascot mood={mood} size="sm" />
        {showEmergency ? (
          <span className="tippy-activity-dot tippy-activity-alert">!</span>
        ) : summary?.percent != null ? (
          <span className="tippy-activity-dot">{summary.percent}</span>
        ) : (
          <span className="tippy-activity-dot tippy-activity-idle" aria-hidden="true">
            ·
          </span>
        )}
      </button>
    );
  }

  return (
    <section className="tippy-activity tippy-activity-card-shell" data-testid="tippy-activity-center" aria-label="Tippy Activity Center">
      <div className="tippy-activity-head">
        <TippyMascot mood={mood} size="md" />
        <div>
          <p className="section-label">Tippy Activity Center</p>
          <strong>{title}</strong>
        </div>
      </div>
      {idleOnly ? (
        <div className="tippy-activity-idle-line" data-testid="tippy-activity-idle">
          <span>{statusLine}</span>
          {protection ? <span>{protection}</span> : null}
          {onAskTippy ? (
            <button type="button" className="primary tippy-activity-ask" onClick={onAskTippy}>
              Ask Tippy
            </button>
          ) : null}
        </div>
      ) : null}
      {showEmergency ? (
        <button
          type="button"
          className="tippy-activity-card tippy-activity-alert-card"
          data-testid="tippy-activity-emergency"
          onClick={() => onOpenGuard?.()}
        >
          <span className="tippy-activity-file">Protective pause</span>
          <span className="tippy-activity-status">{statusLine}</span>
          <span className="tippy-activity-stage">
            {protection ?? "Open Settings to review Tippy Guard"}
          </span>
          <span className="tippy-activity-cta">Open Tippy Guard</span>
        </button>
      ) : null}
      {summary && !isComplete ? (
        <button
          type="button"
          className="tippy-activity-card"
          data-testid="tippy-activity-active"
          onClick={() => onViewProgress(summary.projectId)}
        >
          <span className="tippy-activity-file">{summary.projectName}</span>
          <span className="tippy-activity-status">
            {summary.percent != null ? `${summary.percent}%` : summary.statusLabel}
            {formatElapsedLabel(summary.elapsedMs)
              ? ` · ${formatElapsedLabel(summary.elapsedMs)}`
              : ""}
          </span>
          <div className="tippy-activity-track" aria-hidden="true">
            {summary.percent != null ? (
              <span style={{ width: `${summary.percent}%` }} />
            ) : (
              <span className="indeterminate" />
            )}
          </div>
          <span className="tippy-activity-stage">{summary.stageLabel}</span>
          {queueCount > 0 ? (
            <span className="tippy-activity-queue">{queueCount} queued</span>
          ) : null}
          <span className="tippy-activity-cta">View Progress</span>
        </button>
      ) : null}
      {isComplete && summary ? (
        <button
          type="button"
          className="tippy-activity-card"
          data-testid="tippy-activity-complete"
          onClick={openLeadActivity}
        >
          <span className="tippy-activity-file">{summary.projectName}</span>
          <span className="tippy-activity-status">
            {mediaOnlyComplete ? "Ready to edit" : "Ready for review"}
          </span>
          <span className="tippy-activity-cta">
            {mediaOnlyComplete ? "Open Project" : "Review Highlights"}
          </span>
        </button>
      ) : null}
      {idleOnly && preferredCancelledCanonical && preferredProjectId ? (
        <button
          type="button"
          className="tippy-activity-card"
          data-testid="tippy-activity-resume-analysis"
          onClick={() => {
            if (onResumeAnalysis) onResumeAnalysis(preferredProjectId);
            else (onOpenProject ?? onViewProgress)(preferredProjectId);
          }}
        >
          <span className="tippy-activity-file">
            {projects.find((item) => item.projectId === preferredProjectId)?.name ??
              preferredCancelledCanonical.projectName}
          </span>
          <span className="tippy-activity-status">Checkpoint ready</span>
          <span className="tippy-activity-cta">Resume Analysis</span>
        </button>
      ) : null}
      {!idleOnly && !summary && !showEmergency ? (
        <button type="button" className="ghost tippy-activity-link" onClick={onOpenQueue}>
          Open queue
        </button>
      ) : null}
    </section>
  );
}
