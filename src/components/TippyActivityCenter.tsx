import { TippyMascot } from "./TippyMascot";
import {
  formatElapsedLabel,
  groupActiveProjects,
  leadActiveJob,
  summarizeProjectJobs,
} from "../lib/processingStages";
import type { EmergencyPauseState, TippyGuardSnapshot } from "../lib/tippyGuard";
import type { JobListItem, ProjectCard } from "../types";

interface TippyActivityCenterProps {
  jobs: JobListItem[];
  projects: ProjectCard[];
  collapsed: boolean;
  guard?: TippyGuardSnapshot | null;
  emergency?: EmergencyPauseState | null;
  onViewProgress: (projectId: string) => void;
  onOpenQueue: () => void;
  onOpenGuard?: () => void;
}

function protectionLabel(guard: TippyGuardSnapshot | null | undefined): string | null {
  if (!guard) return null;
  if (guard.backendGuardActive) return "Guard active";
  return null;
}

export function TippyActivityCenter({
  jobs,
  projects,
  collapsed,
  guard = null,
  emergency = null,
  onViewProgress,
  onOpenQueue,
  onOpenGuard,
}: TippyActivityCenterProps) {
  const activeIds = groupActiveProjects(jobs);
  const showEmergency = Boolean(emergency?.visible);
  const lead = leadActiveJob(jobs.filter((job) => activeIds.includes(job.projectId)));
  const project = lead ? projects.find((item) => item.projectId === lead.projectId) : null;
  const summary = lead
    ? summarizeProjectJobs(
        lead.projectId,
        project?.name ?? lead.projectName,
        lead.projectName,
        jobs,
      )
    : null;
  const queueCount = activeIds.length;
  const idleOnly = activeIds.length === 0 && !showEmergency;
  const mood =
    showEmergency || summary?.tone === "failed"
      ? "error"
      : summary?.tone === "complete"
        ? "done"
        : idleOnly
          ? "idle"
          : "thinking";
  const protection = protectionLabel(guard);
  const statusLine = showEmergency
    ? "Tippy paused work to protect this PC"
    : summary
      ? `${summary.projectName}${summary.percent != null ? ` · ${summary.percent}%` : ""}`
      : "Tippy is ready";

  if (collapsed) {
    return (
      <button
        type="button"
        className="tippy-activity tippy-activity-compact"
        title={statusLine}
        data-testid="tippy-activity-compact"
        onClick={() => {
          if (showEmergency && onOpenGuard) onOpenGuard();
          else if (summary) onViewProgress(summary.projectId);
          else onOpenGuard?.();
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
    <section className="tippy-activity" data-testid="tippy-activity-center" aria-label="Tippy Activity">
      <div className="tippy-activity-head">
        <TippyMascot mood={mood} size="sm" />
        <div>
          <p className="section-label">Activity</p>
          <strong>{idleOnly ? "Tippy is ready" : showEmergency ? "Protective pause" : statusLine}</strong>
        </div>
      </div>
      {idleOnly ? (
        <div className="tippy-activity-idle-line" data-testid="tippy-activity-idle">
          <span>No active processing</span>
          {protection ? <span>{protection}</span> : null}
        </div>
      ) : null}
      {showEmergency ? (
        <button
          type="button"
          className="tippy-activity-card tippy-activity-alert-card"
          data-testid="tippy-activity-emergency"
          onClick={() => onOpenGuard?.()}
        >
          <span className="tippy-activity-file">PC protection</span>
          <span className="tippy-activity-status">Work stays paused until you resume</span>
          <span className="tippy-activity-stage">{protection ?? "Check Tippy Guard in Settings"}</span>
        </button>
      ) : null}
      {summary ? (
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
          <span className="tippy-activity-stage">{summary.stageLabel}</span>
          {queueCount > 1 ? (
            <span className="tippy-activity-queue">{queueCount} in queue</span>
          ) : null}
          <span className="tippy-activity-cta">View Progress</span>
        </button>
      ) : null}
      {!idleOnly && !summary ? (
        <button type="button" className="ghost tippy-activity-link" onClick={onOpenQueue}>
          Open queue
        </button>
      ) : null}
    </section>
  );
}
