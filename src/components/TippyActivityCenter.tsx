import { useState } from "react";

import { TippyMascot } from "./TippyMascot";
import {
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
  preferredProjectId?: string | null;
  collapsed: boolean;
  guard?: TippyGuardSnapshot | null;
  emergency?: EmergencyPauseState | null;
  onViewProgress: (projectId: string) => void;
  onOpenProject?: (projectId: string) => void;
  onResumeAnalysis?: (projectId: string) => void;
  onOpenQueue: () => void;
  onOpenGuard?: () => void;
  onAskTippy?: () => void;
  onReviewHighlights?: () => void;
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
  onReviewHighlights,
}: TippyActivityCenterProps) {
  const [open, setOpen] = useState(false);
  const activeIds = groupActiveProjects(jobs);
  const showEmergency = Boolean(emergency?.visible);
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
  const title = showEmergency
    ? "Tippy paused to protect this PC"
    : mediaOnlyComplete
      ? "Your recording is ready."
      : isComplete
        ? "Ready to review"
        : idleOnly
          ? "Tippy is ready"
          : summary?.statusLabel ?? "Finding highlights";
  const guardWarn = Boolean(guard?.backendGuardActive && (guard.intensiveBlocked || showEmergency));

  function openLeadActivity() {
    if (showEmergency && onOpenGuard) {
      onOpenGuard();
      return;
    }
    if (!summary) {
      onOpenQueue();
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

  return (
    <div className="tippy-activity-compact-wrap">
      <button
        type="button"
        className="tippy-activity tippy-activity-compact"
        title={title}
        data-testid={collapsed ? "tippy-activity-compact" : "tippy-activity-center"}
        onClick={() => {
          if (showEmergency && onOpenGuard) {
            onOpenGuard();
            return;
          }
          setOpen((value) => !value);
        }}
      >
        <TippyMascot mood={mood} size="sm" />
        {showEmergency || guardWarn ? (
          <span className="tippy-activity-dot tippy-activity-alert">!</span>
        ) : summary?.percent != null && summary.active ? (
          <span className="tippy-activity-dot">{summary.percent}</span>
        ) : (
          <span className="tippy-activity-dot tippy-activity-idle" aria-hidden="true">
            ·
          </span>
        )}
        {!collapsed ? <span className="tippy-activity-compact-label">{title}</span> : null}
      </button>
      {open ? (
        <div className="tippy-activity-drawer panel" data-testid="tippy-activity-drawer">
          <strong>{title}</strong>
          {summary ? <p>{summary.projectName}</p> : <p>No active projects</p>}
          {guardWarn || showEmergency ? (
            <button type="button" className="ghost" onClick={() => onOpenGuard?.()}>
              Open Tippy Guard
            </button>
          ) : null}
          {summary ? (
            <button type="button" className="primary" onClick={openLeadActivity}>
              {isComplete ? "Review highlights" : "View progress"}
            </button>
          ) : null}
          {preferredProjectId &&
          onResumeAnalysis &&
          (summary?.tone === "paused" ||
            summary?.tone === "recovery" ||
            summary?.tone === "failed" ||
            summary?.tone === "cancelled") ? (
            <button
              type="button"
              className="ghost"
              data-testid="tippy-activity-resume-analysis"
              onClick={() => onResumeAnalysis(preferredProjectId)}
            >
              Resume
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
