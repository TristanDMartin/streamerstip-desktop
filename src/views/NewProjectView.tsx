import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState } from "react";

import { TippyMascot } from "../components/TippyMascot";
import { isVideoFile } from "../lib/library";
import { formatBytes, formatDuration } from "../lib/format";
import {
  intelligenceModeLabel,
  type IntelligenceMode,
} from "../obs/intelligenceMode";
import {
  buildStagesFromJobs,
  aggregateProgress,
  formatElapsedLabel,
  isJobActive,
  summarizeProjectJobs,
} from "../lib/processingStages";
import type { JobListItem, Project } from "../types";

const MODE_KEY = "tippy-intelligence-mode";
const AUTO_IMPORT_KEY = "tippy-obs-auto-import";

export type NewProjectPhase = "setup" | "processing" | "complete" | "queue";

interface NewProjectViewProps {
  phase: NewProjectPhase;
  project: Project | null;
  jobs: JobListItem[];
  error: string | null;
  onImportPath: (path: string, mode: IntelligenceMode) => Promise<void>;
  onBrowse: () => Promise<string | null>;
  onContinueBackground: () => void;
  onCancelActive: () => Promise<void>;
  onPauseActive: () => Promise<void>;
  onResumeActive: () => Promise<void>;
  onRetryFailed: () => Promise<void>;
  onOpenHighlights: () => void;
  onOpenProject: () => void;
  onOpenLibrary: () => void;
  onOpenApprovals: () => void;
  onConnectObs: () => void;
  onSelectProject: (projectId: string) => void;
}

export function NewProjectView({
  phase,
  project,
  jobs,
  error,
  onImportPath,
  onBrowse,
  onContinueBackground,
  onCancelActive,
  onPauseActive,
  onResumeActive,
  onRetryFailed,
  onOpenHighlights,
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
  const [autoImport, setAutoImport] = useState(() => localStorage.getItem(AUTO_IMPORT_KEY) === "1");
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => {
    localStorage.setItem(MODE_KEY, mode);
  }, [mode]);

  useEffect(() => {
    localStorage.setItem(AUTO_IMPORT_KEY, autoImport ? "1" : "0");
  }, [autoImport]);

  const projectJobs = useMemo(
    () => (project ? jobs.filter((job) => job.projectId === project.projectId) : jobs),
    [jobs, project],
  );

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
    );
  }, [project, jobs]);

  const stages = useMemo(() => {
    if (project?.jobs?.length) {
      return buildStagesFromJobs(project.jobs.map((job) => ({ type: job.type, state: job.state })));
    }
    return buildStagesFromJobs(projectJobs.map((job) => ({ type: job.jobType, state: job.state })));
  }, [project, projectJobs]);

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
  const activeJob = projectJobs.find((job) => isJobActive(job.state) || job.state === "paused");
  const failedJob = projectJobs.find((job) => job.state === "failed");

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
    return (
      <section className="workspace new-project-view" data-testid="new-project-complete">
        <header className="new-project-head">
          <TippyMascot mood="done" size="lg" />
          <p className="eyebrow">New Project</p>
          <h1>Your content is ready!</h1>
          <p className="lede">Tippy finished analyzing your recording.</p>
        </header>
        <div className="new-project-stats">
          <article><strong>{moments}</strong><span>Moments found</span></article>
          <article><strong>{videosReady}</strong><span>Videos ready</span></article>
          <article><strong>{needReview}</strong><span>Need review</span></article>
        </div>
        <ul className="new-project-checklist">
          <li>Recording analyzed</li>
          <li>Highlight previews created</li>
          <li>Completed videos organized</li>
          <li>Ready for creator review</li>
        </ul>
        <div className="new-project-actions">
          <button type="button" className="primary" onClick={onOpenHighlights}>Review My Highlights</button>
          <button type="button" className="ghost" onClick={onOpenProject}>Open Project</button>
          <button type="button" className="ghost" onClick={onOpenLibrary}>Media Library</button>
          <button type="button" className="ghost" onClick={onOpenApprovals}>Approvals</button>
        </div>
      </section>
    );
  }

  if (phase === "processing" && project && summary) {
    const mood = summary.tone === "failed" ? "error" : "thinking";
    return (
      <section className="workspace new-project-view" data-testid="new-project-processing">
        <header className="new-project-head">
          <p className="eyebrow">New Project · Processing</p>
          <TippyMascot mood={mood} size="lg" />
          <h1>Tippy is thinking...</h1>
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
            <strong>{percent != null ? `${percent}%` : summary.tone === "queued" ? "Queued" : summary.tone === "paused" || summary.tone === "recovery" ? "Paused" : "Working"}</strong>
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
                <em>{stage.status === "complete" ? "Complete" : stage.status === "active" ? "Processing" : stage.status === "failed" ? "Failed" : "Waiting"}</em>
              </li>
            ))}
          </ol>
          {summary.error ? <p className="banner">{summary.error}</p> : null}
          {error ? <p className="banner">{error}</p> : null}
        </div>
        <div className="new-project-actions">
          <button type="button" className="primary" onClick={onContinueBackground}>Continue in Background</button>
          {activeJob?.state === "paused" ? (
            <button type="button" className="ghost" onClick={() => void onResumeActive()}>Resume</button>
          ) : activeJob ? (
            <button type="button" className="ghost" onClick={() => void onPauseActive()}>Pause</button>
          ) : null}
          {failedJob ? (
            <button type="button" className="ghost" onClick={() => void onRetryFailed()}>Retry</button>
          ) : null}
          <button type="button" className="ghost" onClick={() => void onCancelActive()} disabled={!activeJob && !failedJob}>
            Cancel
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="workspace new-project-view new-project-premium" data-testid="new-project-setup">
      <header className="new-project-head">
        <TippyMascot mood="idle" size="lg" />
        <p className="eyebrow">New Project</p>
        <h1>Start your next video</h1>
        <p className="lede">
          Import a recording or connect OBS. Tippy keeps original files on this PC.
        </p>
      </header>
      {(localError || error) ? (
        <p className="banner" role="alert">
          {localError ?? error}
        </p>
      ) : null}
      <div className="new-project-grid">
        <article className="panel new-project-card tone-import">
          <div className="new-project-card-head">
            <span className="new-project-icon" aria-hidden="true">
              ▶
            </span>
            <div>
              <p className="section-label">Import Video</p>
              <h2>Bring in a recording from this computer</h2>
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
              event.preventDefault();
              setDragOver(false);
              const file = event.dataTransfer.files?.[0];
              const path = (file as File & { path?: string })?.path;
              if (path) {
                void startImport(path);
              } else {
                setLocalError("Drop a video file from Explorer, or choose Browse Files.");
              }
            }}
          >
            <TippyMascot mood="thinking" size="md" />
            <strong>Drag and drop a video</strong>
            <span>MP4, MOV, MKV, and other supported formats</span>
          </div>
          <button type="button" className="primary" disabled={busy} onClick={() => void browseFiles()}>
            Browse Files
          </button>
          <label className="new-project-mode">
            How Tippy should work
            <select
              aria-label="How Tippy should work"
              value={mode}
              onChange={(event) => setMode(event.target.value as IntelligenceMode)}
            >
              <option value="tippy-local">On this PC — private, local processing</option>
              <option value="tippy-ai-enhanced">AI Enhanced — uses consent and credits when enabled</option>
            </select>
          </label>
          <p className="notice">
            {intelligenceModeLabel(mode)}. Imports stay on this machine unless you choose otherwise later.
          </p>
        </article>
        <article className="panel new-project-card tone-obs">
          <div className="new-project-card-head">
            <span className="new-project-icon" aria-hidden="true">
              ●
            </span>
            <div>
              <p className="section-label">OBS</p>
              <h2>Create from streams and OBS recordings</h2>
            </div>
          </div>
          <ul className="new-project-obs-list">
            <li>Connect OBS for live readiness</li>
            <li>Import finished recordings when you choose</li>
            <li>Watch live captures as they appear</li>
          </ul>
          <label className="snap-toggle">
            <input
              type="checkbox"
              checked={autoImport}
              onChange={(event) => setAutoImport(event.target.checked)}
            />
            Prefer auto-import when OBS recordings finish
          </label>
          <div className="new-project-actions">
            <button type="button" className="primary" onClick={onConnectObs}>
              Connect OBS
            </button>
            <button type="button" className="ghost" onClick={onConnectObs}>
              Open StreamReady
            </button>
            <button type="button" className="ghost" disabled={busy} onClick={() => void browseFiles()}>
              Import an OBS recording
            </button>
          </div>
          <p className="notice">
            StreamReady shows live readiness and captured moments. Progress appears after Tippy starts processing.
            {autoImport ? " Auto-import preference is saved on this PC." : ""}
          </p>
        </article>
      </div>
    </section>
  );
}
