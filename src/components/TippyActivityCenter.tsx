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
  const showFallbackWarn = Boolean(guard && !guard.backendGuardActive);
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
  const extra = Math.max(0, activeIds.length - 1);
  const idleOnly = activeIds.length === 0 && !showEmergency && !showFallbackWarn;
  const mood =
    showEmergency || summary?.tone === "failed"
      ? "error"
      : summary?.tone === "complete"
        ? "done"
        : idleOnly
          ? "idle"
          : "thinking";
  const elapsed = formatElapsedLabel(summary?.elapsedMs ?? null);
  const statusLine = showEmergency
    ? emergency?.issue ?? "Tippy Guard paused processing"
    : summary
      ? `${summary.statusLabel}${summary.percent != null ? ` · ${summary.percent}%` : ""}${elapsed ? ` · ${elapsed}` : ""}`
      : showFallbackWarn
        ? "Tippy Guard telemetry only — not fully protected"
        : "No background work";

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
        ) : idleOnly ? (
          <span className="tippy-activity-dot tippy-activity-idle" aria-hidden="true">
            ·
          </span>
        ) : (
          <span className="tippy-activity-pulse" />
        )}
      </button>
    );
  }

  return (
    <section className="tippy-activity" data-testid="tippy-activity-center" aria-label="Tippy Activity">
      <div className="tippy-activity-head">
        <TippyMascot mood={mood} size="sm" />
        <div>
          <p className="section-label">Tippy Activity</p>
          <strong>
            {showEmergency
              ? "Protective pause"
              : activeIds.length > 0
                ? `${activeIds.length} project${activeIds.length === 1 ? "" : "s"} processing`
                : "No background work"}
          </strong>
        </div>
      </div>
      {idleOnly ? (
        <div className="tippy-activity-card tippy-activity-idle" data-testid="tippy-activity-idle">
          <span className="tippy-activity-file">Activity Center</span>
          <span className="tippy-activity-status">No background work</span>
          <span className="tippy-activity-stage">
            {guard?.backendGuardActive
              ? "Tippy Guard backend armed"
              : "Waiting for Tippy Guard backend"}
          </span>
        </div>
      ) : null}
      {showEmergency ? (
        <button
          type="button"
          className="tippy-activity-card tippy-activity-guard"
          data-testid="tippy-activity-emergency"
          onClick={() => onOpenGuard?.()}
        >
          <span className="tippy-activity-file">Tippy Guard</span>
          <span className="tippy-activity-status">{emergency?.issue ?? "Critical pressure"}</span>
          <span className="tippy-activity-stage">
            {emergency?.protectionSource === "fallback"
              ? "Telemetry only — backend Guard not verified"
              : emergency?.recoveryState ?? "Backend Guard active"}
          </span>
          <span className="tippy-activity-stage">
            {emergency?.projectName ? `Project · ${emergency.projectName}` : "Project not verified"}
            {emergency?.stage ? ` · ${emergency.stage}` : ""}
          </span>
          <span className="tippy-activity-stage">
            Processing stopped:{" "}
            {emergency?.processingStopped == null
              ? "Not verified"
              : emergency.processingStopped
                ? "Yes"
                : "No"}
            {" · "}
            Workers:{" "}
            {emergency?.workersTerminated == null
              ? "Not verified"
              : emergency.workersTerminated
                ? "Terminated"
                : "Not verified dead"}
            {" · "}
            Checkpoint:{" "}
            {emergency?.checkpointExists == null
              ? "Not verified"
              : emergency.checkpointExists
                ? "Available"
                : "None verified"}
          </span>
        </button>
      ) : null}
      {guard && !guard.backendGuardActive && !showEmergency ? (
        <button
          type="button"
          className="tippy-activity-card tippy-activity-guard-warn"
          data-testid="tippy-activity-fallback"
          onClick={() => onOpenGuard?.()}
        >
          <span className="tippy-activity-file">Tippy Guard</span>
          <span className="tippy-activity-status">Telemetry only — not fully protected</span>
        </button>
      ) : null}
      {summary ? (
        <button type="button" className="tippy-activity-card" onClick={() => onViewProgress(summary.projectId)}>
          <span className="tippy-activity-file">{summary.fileName}</span>
          <span className="tippy-activity-status">
            {summary.statusLabel}
            {summary.percent != null ? ` · ${summary.percent}%` : ""}
            {elapsed ? ` · ${elapsed}` : ""}
            {summary.etaMs != null ? ` · ETA ~${formatElapsedLabel(summary.etaMs)}` : ""}
          </span>
          <span className="tippy-activity-track" aria-hidden="true">
            {summary.percent != null ? (
              <span style={{ width: `${summary.percent}%` }} />
            ) : (
              <span className="indeterminate" />
            )}
          </span>
          <span className="tippy-activity-stage">{summary.stageLabel}</span>
          {guard?.suspendProcessing ? (
            <span className="tippy-activity-stage">Tippy Guard · processing suspended</span>
          ) : null}
        </button>
      ) : null}
      {extra > 0 ? (
        <button type="button" className="ghost tippy-activity-more" onClick={onOpenQueue}>
          +{extra} more · View queue
        </button>
      ) : summary ? (
        <button type="button" className="ghost tippy-activity-more" onClick={() => onViewProgress(summary.projectId)}>
          View Progress
        </button>
      ) : onOpenGuard ? (
        <button type="button" className="ghost tippy-activity-more" onClick={onOpenGuard}>
          View System Diagnostics
        </button>
      ) : null}
    </section>
  );
}
