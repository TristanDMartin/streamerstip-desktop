import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState } from "react";

import { TippyMascot } from "../components/TippyMascot";
import { IconCapture, IconUpload, IconVideo } from "../components/Icons";
import { isVideoFile } from "../lib/library";
import { formatBytes, formatDuration } from "../lib/format";
import {
  intelligenceModeLabel,
  type IntelligenceMode,
} from "../obs/intelligenceMode";
import {
  buildStagesFromJobs,
  aggregateProgress,
  canContinueInBackground,
  formatElapsedLabel,
  isJobActive,
  processingHeadline,
  processingStatusBadge,
  stageStatusLabel,
  summarizeProjectJobs,
} from "../lib/processingStages";
import {
  jobForbidsRestart,
  projectMediaForbidsRestart,
} from "../lib/mediaRestartPolicy";
import { formatFindAiGuardRefusal } from "../lib/longformAnalysisProgress";
import type { TippyGuardSnapshot } from "../lib/tippyGuard";
import type { JobListItem, Project } from "../types";

const MODE_KEY = "tippy-intelligence-mode";

export type NewProjectPhase = "setup" | "processing" | "complete" | "queue";

interface NewProjectViewProps {
  phase: NewProjectPhase;
  focus?: "import" | "obs";
  project: Project | null;
  jobs: JobListItem[];
  error: string | null;
  guard?: TippyGuardSnapshot | null;
  aiEnhancedAvailable?: boolean;
  onImportPath: (path: string, mode: IntelligenceMode) => Promise<void>;
  onBrowse: () => Promise<string | null>;
  onContinueBackground: () => void;
  onCancelActive: () => Promise<void>;
  onPauseActive: () => Promise<void>;
  onResumeActive: () => Promise<void>;
  onRetryFailed: () => Promise<void>;
  onOpenHighlights: () => void;
  onFindAiHighlights: () => Promise<void>;
  onOpenProject: () => void;
  onOpenLibrary: () => void;
  onOpenApprovals: () => void;
  onConnectObs: () => void;
  onSelectProject: (projectId: string) => void;
}

export function NewProjectView({
  phase,
  focus,
  project,
  jobs,
  error,
  guard = null,
  aiEnhancedAvailable = false,
  onImportPath,
  onBrowse,
  onContinueBackground,
  onCancelActive,
  onPauseActive,
  onResumeActive,
  onRetryFailed,
  onOpenHighlights,
  onFindAiHighlights,
  onOpenProject,
  onOpenLibrary,
  onOpenApprovals,
  onConnectObs,
  onSelectProject,
}: NewProjectViewProps) {
  const [mode, setMode] = useState<IntelligenceMode>(() => {
    const saved = localStorage.getItem(MODE_KEY);
    return saved === "tippy-ai-enhanced" ? "tippy-ai-enhanced" : "tippy-local";
  });
  const [busy, setBusy] = useState(false);
  const [resumeBusy, setResumeBusy] = useState(false);
  const [findAiBusy, setFindAiBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const guardVerified = Boolean(guard?.backendGuardActive);

  useEffect(() => {
    if (!aiEnhancedAvailable && mode === "tippy-ai-enhanced") {
      setMode("tippy-local");
    }
  }, [aiEnhancedAvailable, mode]);

  useEffect(() => {
    localStorage.setItem(MODE_KEY, mode);
  }, [mode]);

  useEffect(() => {
    if (phase !== "setup" || focus !== "import") return;
    const card = document.querySelector<HTMLElement>('[data-testid="new-project-import-card"]');
    card?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    card?.focus();
  }, [phase, focus]);

  const projectJobs = useMemo(
    () => (project ? jobs.filter((job) => job.projectId === project.projectId) : jobs),
    [jobs, project],
  );

  const guardBlocked = Boolean(
    guard &&
      (guard.intensiveBlocked ||
        guard.suspendProcessing ||
        guard.crashRecovery ||
        guard.restartLoopBlocked),
  );
  const guardReason =
    (guard?.reasons?.length ? guard.reasons.join(" · ") : null) ||
    guard?.statusMessage ||
    (guardBlocked
      ? "Tippy Guard refused intensive processing (no Guard session authorization)."
      : null);

  const summary = useMemo(() => {
    if (!project) {
      return null;
    }
    const media = project.media[project.media.length - 1];
    return summarizeProjectJobs(
      project.projectId,
      project.name,
      media?.fileName ?? project.name,
      jobs,
      project.jobs,
      { guardBlocked, guardReason },
    );
  }, [project, jobs, guardBlocked, guardReason]);

  const stages = useMemo(() => {
    if (summary?.stages?.length) {
      return summary.stages;
    }
    if (project?.jobs?.length) {
      return buildStagesFromJobs(
        project.jobs.map((job) => ({
          type: job.type,
          state: job.state,
          startedAt: job.startedAt,
        })),
        { blockedByGuard: guardBlocked },
      );
    }
    return buildStagesFromJobs(
      projectJobs.map((job) => ({ type: job.jobType, state: job.state })),
      { blockedByGuard: guardBlocked },
    );
  }, [summary, project, projectJobs, guardBlocked]);

  const percent = useMemo(() => {
    if (project?.jobs?.length) {
      return aggregateProgress(project.jobs);
    }
    return aggregateProgress(projectJobs.map((job) => ({ progress: job.progress, state: job.state })));
  }, [project, projectJobs]);

  const media = project?.media[project.media.length - 1] ?? null;
  const videosReady = project?.exports.filter((item) => Boolean(item.path)).length ?? 0;
  const moments = project?.moments.length ?? 0;
  const needReview = moments;
  const activeJob = projectJobs.find(
    (job) =>
      isJobActive(job.state) ||
      job.state === "paused" ||
      ((job.state === "cancelled" || job.state === "failed") &&
        job.jobType === "canonical_vod_job"),
  );
  const failedJob = projectJobs.find((job) => job.state === "failed");
  const restartForbidden = Boolean(
    project &&
      projectMediaForbidsRestart({
        sourceBytes: media?.sourceBytes ?? media?.probe?.sizeBytes ?? null,
        sizeBytes: media?.probe?.sizeBytes ?? null,
        jobs: project.jobs,
        mediaId: media?.mediaId ?? null,
      }),
  );
  const canRetryFailed =
    Boolean(failedJob) &&
    failedJob?.jobType !== "canonical_vod_job" &&
    !restartForbidden &&
    !jobForbidsRestart(failedJob ?? {}) &&
    !(activeJob?.state === "paused" && jobForbidsRestart(activeJob));
  const canResumeActive =
    Boolean(activeJob) &&
    !restartForbidden &&
    !jobForbidsRestart(activeJob ?? {}) &&
    (activeJob?.state === "paused" ||
      ((activeJob?.state === "cancelled" || activeJob?.state === "failed") &&
        activeJob?.jobType === "canonical_vod_job"));

  async function startImport(path: string) {
    if (!isVideoFile(path)) {
      setLocalError("Choose an MP4, MOV, MKV, or other supported video file.");
      return;
    }
    setBusy(true);
    setLocalError(null);
    try {
      await onImportPath(path, mode);
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function browseFiles() {
    setBusy(true);
    setLocalError(null);
    try {
      const path = await onBrowse();
      if (path) {
        await startImport(path);
      }
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (phase === "queue") {
    const grouped = new Map<string, JobListItem[]>();
    for (const job of jobs) {
      const list = grouped.get(job.projectId) ?? [];
      list.push(job);
      grouped.set(job.projectId, list);
    }
    return (
      <section className="workspace new-project-view" data-testid="new-project-queue">
        <header className="new-project-head">
          <p className="eyebrow">Tippy Activity</p>
          <h1>Processing queue</h1>
          <p className="lede">Every job below comes from the shared workspace state.</p>
        </header>
        <div className="new-project-queue-list">
          {[...grouped.entries()].map(([projectId, list]) => {
            const lead = list[0];
            return (
              <button
                key={projectId}
                type="button"
                className="panel new-project-queue-card"
                onClick={() => onSelectProject(projectId)}
              >
                <strong>{lead.projectName}</strong>
                <span>{list.length} job{list.length === 1 ? "" : "s"}</span>
                <span>{list.map((job) => job.state).join(" · ")}</span>
              </button>
            );
          })}
        </div>
      </section>
    );
  }

  if (phase === "complete" && project && summary) {
    // Media-only imports auto-open the studio (App.tsx). This screen is reserved for
    // completed AI analysis / clip generation; mediaOnly below is a rare fallback only.
    const mediaOnly = moments === 0;
    return (
      <section className="workspace new-project-view" data-testid="new-project-complete">
        <header className="new-project-head">
          <TippyMascot mood="done" size="lg" />
          <p className="eyebrow">{mediaOnly ? "Recording" : "New Project"}</p>
          <h1>{mediaOnly ? "Your recording is imported!" : "Your content is ready!"}</h1>
          <p className="lede">
            {mediaOnly
              ? "Your recording is imported. Confirm playback on Home, then start AI analysis when you are ready."
              : moments === 1
                ? "Tippy found 1 highlight ready for review."
                : `Tippy found ${moments} highlights ready for review.`}
          </p>
        </header>
        <div className="new-project-stats">
          <article><strong>{moments}</strong><span>Moments found</span></article>
          <article><strong>{videosReady}</strong><span>Videos ready</span></article>
          <article><strong>{needReview}</strong><span>Need review</span></article>
        </div>
        <ul className="new-project-checklist">
          {mediaOnly ? (
            <>
              <li>Original recording preserved</li>
              <li>Metadata loaded</li>
              <li>AI analysis not started</li>
            </>
          ) : (
            <>
              <li>Recording analyzed</li>
              <li>Highlight previews created</li>
              <li>Completed videos organized</li>
              <li>Ready for creator review</li>
            </>
          )}
        </ul>
        {mediaOnly ? (
          <p className="notice" data-testid="media-only-ai-note">
            AI analysis begins only when you request Find AI. Tippy VOD Intelligence is preferred; Scout is not the silent default.
          </p>
        ) : null}
        <div className="new-project-actions">
          <button type="button" className="primary" onClick={onOpenProject}>
            Open Project
          </button>
          {mediaOnly ? (
            <button
              type="button"
              className="ghost"
              disabled={findAiBusy}
              data-testid="find-ai-highlights"
              onClick={() => {
                if (findAiBusy) return;
                setFindAiBusy(true);
                setLocalError(null);
                void onFindAiHighlights()
                  .catch((err: unknown) => {
                    const message = err instanceof Error ? err.message : String(err);
                    setLocalError(formatFindAiGuardRefusal(message) ?? message);
                  })
                  .finally(() => setFindAiBusy(false));
              }}
            >
              {findAiBusy ? "Starting…" : "Find AI Highlights"}
            </button>
          ) : null}
          <button
            type="button"
            className="ghost"
            disabled={moments === 0}
            aria-disabled={moments === 0}
            title={moments === 0 ? "No highlights yet" : undefined}
            data-testid="review-my-highlights"
            onClick={onOpenHighlights}
          >
            Review My Highlights
          </button>
          <button type="button" className="ghost" onClick={onOpenLibrary}>Media Library</button>
          <button type="button" className="ghost" onClick={onOpenApprovals}>Approvals</button>
        </div>
        {(localError || error) ? (
          <p className="banner" role="alert">{localError ?? error}</p>
        ) : null}
      </section>
    );
  }

  if (phase === "processing" && project && summary) {
    const mood =
      summary.tone === "failed" || summary.tone === "blocked" || summary.tone === "cancelled"
        ? "error"
        : "thinking";
    const showContinue = canContinueInBackground(summary);
    const recoveryLabel =
      summary.tone === "blocked"
        ? "Open Project"
        : summary.tone === "cancelled"
          ? "Open Project"
          : summary.tone === "failed" && canRetryFailed
            ? "Retry failed step"
            : summary.tone === "failed"
              ? "Open Project"
              : null;
    return (
      <section className="workspace new-project-view" data-testid="new-project-processing">
        <header className="new-project-head">
          <p className="eyebrow">New Project · Processing</p>
          <TippyMascot mood={mood} size="lg" />
          <h1>{processingHeadline(summary.tone)}</h1>
          <p className="lede">{summary.stageLabel}</p>
        </header>
        <div className="new-project-source panel">
          {media?.thumbnailPath ? (
            <img src={convertFileSrc(media.thumbnailPath)} alt="" />
          ) : (
            <div className="new-project-thumb-fallback" aria-hidden="true" />
          )}
          <div>
            <strong>{media?.fileName ?? project.name}</strong>
            <span>
              {project.name} · {intelligenceModeLabel(mode)}
            </span>
            {media?.probe ? (
              <span>
                {formatDuration(media.probe.durationMs)} · {formatBytes(media.probe.sizeBytes)}
              </span>
            ) : null}
          </div>
        </div>
        <div className="new-project-progress panel">
          <div className="new-project-progress-meta">
            <strong data-testid="processing-status-badge">
              {processingStatusBadge(summary.tone, percent)}
            </strong>
            <span>
              {summary.statusLabel}
              {formatElapsedLabel(summary.elapsedMs) ? ` · Elapsed ${formatElapsedLabel(summary.elapsedMs)}` : ""}
              {summary.etaMs != null && formatElapsedLabel(summary.etaMs)
                ? ` · ETA ~${formatElapsedLabel(summary.etaMs)}`
                : ""}
            </span>
          </div>
          <div className="new-project-progress-track" aria-hidden="true">
            {percent != null ? <span style={{ width: `${percent}%` }} /> : <span className="indeterminate" />}
          </div>
          <ol className="new-project-stages">
            {stages.map((stage) => (
              <li key={stage.id} data-status={stage.status}>
                <span>{stage.label}</span>
                <em>{stageStatusLabel(stage.status)}</em>
              </li>
            ))}
          </ol>
          {summary.error ? (
            <p className="banner" role="alert" data-testid="processing-failure-reason">
              {summary.error}
            </p>
          ) : null}
          {error ? <p className="banner" role="alert">{error}</p> : null}
          {localError ? <p className="banner" role="alert">{localError}</p> : null}
        </div>
        <div className="new-project-actions">
          {showContinue ? (
            <button type="button" className="primary" onClick={onContinueBackground}>
              Continue in Background
            </button>
          ) : (
            <button
              type="button"
              className="primary"
              data-testid="processing-primary-recovery"
              onClick={
                summary.tone === "failed" && canRetryFailed
                  ? () => {
                      setResumeBusy(true);
                      setLocalError(null);
                      void onRetryFailed()
                        .catch((err: unknown) => {
                          setLocalError(err instanceof Error ? err.message : String(err));
                        })
                        .finally(() => setResumeBusy(false));
                    }
                  : onOpenProject
              }
            >
              {recoveryLabel ?? "Open Project"}
            </button>
          )}
          {canResumeActive ? (
            <button
              type="button"
              className="ghost"
              disabled={resumeBusy}
              aria-busy={resumeBusy}
              data-testid="resume-active-job"
              onClick={() => {
                if (resumeBusy) return;
                setResumeBusy(true);
                setLocalError(null);
                void onResumeActive()
                  .catch((err: unknown) => {
                    setLocalError(err instanceof Error ? err.message : String(err));
                  })
                  .finally(() => setResumeBusy(false));
              }}
            >
              {resumeBusy
                ? "Resuming…"
                : activeJob?.state === "cancelled" || activeJob?.state === "failed"
                  ? "Resume Analysis"
                  : "Resume"}
            </button>
          ) : activeJob && activeJob.state !== "paused" && activeJob.state !== "cancelled" && activeJob.state !== "failed" ? (
            <button type="button" className="ghost" onClick={() => void onPauseActive()} disabled={resumeBusy}>
              Pause
            </button>
          ) : null}
          {canRetryFailed ? (
            <button
              type="button"
              className="ghost"
              data-testid="retry-failed-job"
              onClick={() => void onRetryFailed()}
              disabled={resumeBusy}
            >
              Retry
            </button>
          ) : null}
          {restartForbidden ? (
            <p className="notice" data-testid="restart-forbidden-notice">
              This recording stays offline. Tippy will not reopen or process it.
            </p>
          ) : null}
          <button type="button" className="ghost" onClick={() => void onCancelActive()} disabled={resumeBusy || (!activeJob && !failedJob)}>
            Cancel
          </button>
        </div>
        {resumeBusy ? (
          <p className="notice" data-testid="resume-loading">Resuming paused work…</p>
        ) : null}
        {localError ? (
          <p className="banner" role="alert">{localError}</p>
        ) : null}
      </section>
    );
  }

  return (
    <section className="workspace new-project-view new-project-premium" data-testid="new-project-setup">
      <header className="new-project-head new-project-head-center">
        <TippyMascot mood="idle" size="lg" />
        <h1>What are we creating today?</h1>
        <p className="lede">
          Choose how you want to bring your content into Tippy Studio.
        </p>
      </header>
      {(localError || error) ? (
        <p className="banner" role="alert">
          {localError ?? error}
        </p>
      ) : null}
      <div className="new-project-grid">
        <article
          className={["panel new-project-card tone-import", focus === "import" ? "is-focused" : ""]
            .filter(Boolean)
            .join(" ")}
          data-testid="new-project-import-card"
          tabIndex={-1}
        >
          <div className="new-project-card-head">
            <span className="new-project-icon" aria-hidden="true">
              <IconVideo />
            </span>
            <div>
              <p className="section-label">Import Video</p>
              <h2>Turn an existing recording into shareable highlights</h2>
            </div>
          </div>
          <div
            className={dragOver ? "new-project-drop on" : "new-project-drop"}
            data-testid="new-project-drop"
            onDragEnter={(event) => {
              event.preventDefault();
              setDragOver(true);
            }}
            onDragOver={(event) => event.preventDefault()}
            onDragLeave={() => setDragOver(false)}
            onDrop={(event) => {
              // Visual-only. WebView2 DataTransfer does not expose OS paths; App.tsx
              // getCurrentWebview().onDragDropEvent owns Explorer→window import (ED-018).
              event.preventDefault();
              setDragOver(false);
            }}
          >
            <span className="new-project-drop-icon" aria-hidden="true">
              <IconUpload />
            </span>
            <strong>Drag and drop a video</strong>
            <span>MP4, MOV, MKV and more</span>
          </div>
          <button type="button" className="primary" disabled={busy} onClick={() => void browseFiles()}>
            Browse Files
          </button>
        </article>
        <article className="panel new-project-card tone-obs">
          <div className="new-project-card-head">
            <span className="new-project-icon" aria-hidden="true">
              <IconCapture />
            </span>
            <div>
              <p className="section-label">Create with OBS</p>
              <h2>Capture your best moments directly from your stream</h2>
            </div>
          </div>
          <p className="new-project-obs-copy">
            Connect OBS to open StreamReady. Advanced OBS settings stay in StreamReady.
          </p>
          <div className="new-project-actions">
            <button type="button" className="primary" onClick={onConnectObs}>
              Connect OBS
            </button>
            <button type="button" className="secondary" onClick={onConnectObs}>
              Open StreamReady
            </button>
          </div>
        </article>
      </div>
      <section className="panel new-project-intelligence" aria-label="How Tippy should process content">
        <h2>How should Tippy process your content?</h2>
        <p className="lede">This setting applies to Import Video and Create with OBS.</p>
        <div className="new-project-mode-cards" role="radiogroup" aria-label="Processing mode">
          <label className={mode === "tippy-local" ? "new-project-mode-card on" : "new-project-mode-card"}>
            <input
              type="radio"
              name="tippy-intelligence"
              value="tippy-local"
              checked={mode === "tippy-local"}
              onChange={() => setMode("tippy-local")}
            />
            <strong>Tippy Local</strong>
            <span>Private on-device processing</span>
          </label>
          <label
            className={[
              "new-project-mode-card",
              mode === "tippy-ai-enhanced" ? "on" : "",
              aiEnhancedAvailable ? "" : "is-disabled",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            <input
              type="radio"
              name="tippy-intelligence"
              value="tippy-ai-enhanced"
              checked={mode === "tippy-ai-enhanced"}
              disabled={!aiEnhancedAvailable}
              onChange={() => {
                if (aiEnhancedAvailable) setMode("tippy-ai-enhanced");
              }}
            />
            <strong>AI Enhanced</strong>
            <span>
              {aiEnhancedAvailable
                ? "Advanced reasoning with cloud consent"
                : "Unavailable until cloud consent is enabled"}
            </span>
          </label>
        </div>
        {guardVerified ? (
          <p className="notice">Tippy Guard monitors your system during processing.</p>
        ) : null}
      </section>
    </section>
  );
}
