import { TippyMascot } from "./TippyMascot";
import {
  groupActiveProjects,
  leadActiveJob,
  summarizeProjectJobs,
} from "../lib/processingStages";
import type { JobListItem, ProjectCard } from "../types";

interface TippyActivityCenterProps {
  jobs: JobListItem[];
  projects: ProjectCard[];
  collapsed: boolean;
  onViewProgress: (projectId: string) => void;
  onOpenQueue: () => void;
}

export function TippyActivityCenter({
  jobs,
  projects,
  collapsed,
  onViewProgress,
  onOpenQueue,
}: TippyActivityCenterProps) {
  const activeIds = groupActiveProjects(jobs);
  if (activeIds.length === 0) {
    return null;
  }
  const lead = leadActiveJob(jobs.filter((job) => activeIds.includes(job.projectId)));
  if (!lead) {
    return null;
  }
  const project = projects.find((item) => item.projectId === lead.projectId);
  const summary = summarizeProjectJobs(
    lead.projectId,
    project?.name ?? lead.projectName,
    lead.projectName,
    jobs,
  );
  const extra = Math.max(0, activeIds.length - 1);
  const mood =
    summary.tone === "failed" ? "error" : summary.tone === "complete" ? "done" : "thinking";

  if (collapsed) {
    return (
      <button
        type="button"
        className="tippy-activity tippy-activity-compact"
        title={`${summary.fileName} · ${summary.statusLabel}${summary.percent != null ? ` · ${summary.percent}%` : ""}`}
        data-testid="tippy-activity-compact"
        onClick={() => onViewProgress(summary.projectId)}
      >
        <TippyMascot mood={mood} size="sm" />
        {summary.percent != null ? <span className="tippy-activity-dot">{summary.percent}</span> : <span className="tippy-activity-pulse" />}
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
            {activeIds.length} project{activeIds.length === 1 ? "" : "s"} processing
          </strong>
        </div>
      </div>
      <button type="button" className="tippy-activity-card" onClick={() => onViewProgress(summary.projectId)}>
        <span className="tippy-activity-file">{summary.fileName}</span>
        <span className="tippy-activity-status">
          {summary.statusLabel}
          {summary.percent != null ? ` · ${summary.percent}%` : ""}
        </span>
        <span className="tippy-activity-track" aria-hidden="true">
          {summary.percent != null ? (
            <span style={{ width: `${summary.percent}%` }} />
          ) : (
            <span className="indeterminate" />
          )}
        </span>
        <span className="tippy-activity-stage">{summary.stageLabel}</span>
      </button>
      {extra > 0 ? (
        <button type="button" className="ghost tippy-activity-more" onClick={onOpenQueue}>
          +{extra} more · View queue
        </button>
      ) : (
        <button type="button" className="ghost tippy-activity-more" onClick={() => onViewProgress(summary.projectId)}>
          View Progress
        </button>
      )}
    </section>
  );
}
