import { FormEvent, useEffect, useMemo, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";

import { TippyMascot } from "../components/TippyMascot";
import {
  IconCapture,
  IconPlus,
  IconProjects,
  IconReview,
  IconUpload,
} from "../components/Icons";
import { listLibrary } from "../api";
import { applyCanonicalMediaContract } from "../lib/highlightDedupe";
import { isJobActive } from "../lib/processingStages";
import type { TippyGuardSnapshot } from "../lib/tippyGuard";
import type { JobListItem, LibraryItem, ProjectCard } from "../types";

interface HomeViewProps {
  projects: ProjectCard[];
  jobs: JobListItem[];
  guard?: TippyGuardSnapshot | null;
  onOpen: (projectId: string) => void;
  onOpenProjects: () => void;
  onOpenApprovals: () => void;
  onOpenStreamReady: () => void;
  onOpenHighlights: () => void;
  onAskTippy: () => void;
  onNewProject: () => void;
  onImportVideo: () => void;
  onConnectObs: () => void;
  onOpenGuard: () => void;
  onViewProgress: (projectId: string) => void;
}

function pendingApprovals(items: LibraryItem[]): LibraryItem[] {
  return applyCanonicalMediaContract(
    items.filter(
      (item) =>
        item.encounter &&
        !item.trashedAt &&
        !item.missing &&
        !item.encounterDecision &&
        item.encounter.outcome !== "false-positive",
    ),
  );
}

function highlightCount(items: LibraryItem[]): number {
  return applyCanonicalMediaContract(
    items.filter((item) => item.encounter && !item.trashedAt && !item.missing),
  ).length;
}

export function HomeView({
  projects,
  jobs,
  guard = null,
  onOpen,
  onOpenProjects,
  onOpenApprovals,
  onOpenStreamReady,
  onOpenHighlights,
  onAskTippy,
  onNewProject,
  onImportVideo,
  onConnectObs,
  onOpenGuard,
  onViewProgress,
}: HomeViewProps) {
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const recentProjects = useMemo(
    () =>
      [...projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6),
    [projects],
  );
  const awaiting = useMemo(() => pendingApprovals(libraryItems).slice(0, 6), [libraryItems]);
  const highlightsTotal = useMemo(() => highlightCount(libraryItems), [libraryItems]);
  const activeJobs = useMemo(
    () => jobs.filter((job) => isJobActive(job.state) || job.state === "paused"),
    [jobs],
  );
  const guardVerified = Boolean(guard?.backendGuardActive);
  const guardLine = !guard
    ? "Tippy Guard status unavailable"
    : guardVerified
      ? "Tippy Guard is protecting this PC"
      : "Tippy Guard readings are limited — open Settings for details";

  useEffect(() => {
    let active = true;
    void listLibrary()
      .then((catalog) => {
        if (active) setLibraryItems(catalog.items ?? []);
      })
      .catch(() => {
        if (active) setLibraryItems([]);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <section className="home-premium" data-testid="home-board">
      <header className="home-welcome">
        <div>
          <h1>Welcome to Tippy Studio</h1>
          <p className="lede">Your content. Your creativity. Powered by Tippy.</p>
        </div>
        <div className="home-welcome-mascot" aria-hidden="true">
          <TippyMascot mood="idle" size="lg" />
        </div>
      </header>

      <section className="home-action-cards" aria-label="Start creating">
        <button
          type="button"
          className="home-action-card tone-import"
          data-testid="home-import-video"
          onClick={onImportVideo}
        >
          <span className="home-action-icon" aria-hidden="true">
            <IconUpload />
          </span>
          <strong>Import Video</strong>
          <span>Find highlights in your recordings</span>
          <em>Get started</em>
        </button>
        <button
          type="button"
          className="home-action-card tone-obs"
          data-testid="home-connect-obs"
          onClick={onConnectObs}
        >
          <span className="home-action-icon" aria-hidden="true">
            <IconCapture />
          </span>
          <strong>Connect OBS</strong>
          <span>Create content as you stream</span>
          <em>Open StreamReady</em>
        </button>
      </section>

      <section className="home-count-row" aria-label="Workspace counts">
        <button type="button" className="home-count-card accent-projects" onClick={onOpenProjects}>
          <span className="home-count-icon" aria-hidden="true">
            <IconProjects />
          </span>
          <span className="section-label">Projects</span>
          <strong>{projects.length}</strong>
        </button>
        <button type="button" className="home-count-card accent-highlights" onClick={onOpenHighlights}>
          <span className="home-count-icon" aria-hidden="true">
            <IconPlus />
          </span>
          <span className="section-label">Highlights</span>
          <strong>{highlightsTotal}</strong>
        </button>
        <button type="button" className="home-count-card accent-review" onClick={onOpenApprovals}>
          <span className="home-count-icon" aria-hidden="true">
            <IconReview />
          </span>
          <span className="section-label">Awaiting review</span>
          <strong>{awaiting.length}</strong>
        </button>
      </section>

      <section className="home-section home-quick-section" aria-label="Quick actions">
        <div className="home-section-head">
          <h2>Quick actions</h2>
        </div>
        <div className="home-quick-actions">
          <button type="button" className="home-quick-card tone-capture" onClick={onOpenStreamReady}>
            <span className="section-label">Capture</span>
            <strong>StreamReady</strong>
            <span>Check live readiness</span>
          </button>
          <button type="button" className="home-quick-card tone-ai" onClick={onOpenHighlights}>
            <span className="section-label">AI Tools</span>
            <strong>Highlights</strong>
            <span>Review detected moments</span>
          </button>
          <button type="button" className="home-quick-card tone-primary" onClick={onOpenApprovals}>
            <span className="section-label">Primary Action</span>
            <strong>Approvals</strong>
            <span>Approve clips to publish later</span>
          </button>
          <button type="button" className="home-quick-card tone-ai" onClick={onAskTippy}>
            <span className="section-label">AI Tools</span>
            <strong>Ask Tippy</strong>
            <span>Get help with your next edit</span>
          </button>
        </div>
        {activeJobs.length > 0 ? (
          <div className="home-active-jobs">
            <p className="section-label">Processing now</p>
            <ul>
              {activeJobs.slice(0, 3).map((job) => (
                <li key={job.jobId}>
                  <button type="button" className="text-button" onClick={() => onViewProgress(job.projectId)}>
                    {job.projectName}
                    {typeof job.progress === "number"
                      ? ` · ${Math.round(Math.min(1, Math.max(0, job.progress)) * 100)}%`
                      : ""}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <div className="home-premium-grid">
        <section className="panel home-section home-section-compact">
          <div className="home-section-head">
            <h2>Recent Projects</h2>
            <button type="button" className="text-button" onClick={onOpenProjects}>
              View all
            </button>
          </div>
          {recentProjects.length === 0 ? (
            <div className="home-empty home-empty-compact" data-testid="home-empty-projects">
              <strong>Create your first project</strong>
              <p>Import a video to get started</p>
              <button type="button" className="primary" onClick={onNewProject}>
                + New Project
              </button>
            </div>
          ) : (
            <ul className="home-project-grid">
              {recentProjects.map((project) => (
                <li key={project.projectId}>
                  <button
                    type="button"
                    className="home-project-tile"
                    onClick={() => onOpen(project.projectId)}
                  >
                    <span className="home-project-thumb" aria-hidden="true" />
                    <strong>{project.name}</strong>
                    <span>
                      {project.error
                        ? "Needs attention"
                        : `${project.mediaCount} video${project.mediaCount === 1 ? "" : "s"}`}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel home-section home-section-compact">
          <div className="home-section-head">
            <h2>Ready for Approval</h2>
            <button type="button" className="text-button" onClick={onOpenApprovals}>
              Open Approvals
            </button>
          </div>
          {awaiting.length === 0 ? (
            <div className="home-empty home-empty-compact">
              <strong>You&apos;re all caught up</strong>
              <p>New highlights will appear here when ready</p>
            </div>
          ) : (
            <ul className="home-approval-grid">
              {awaiting.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="home-approval-tile"
                    onClick={onOpenApprovals}
                  >
                    {item.thumbnailPath ? (
                      <img
                        src={convertFileSrc(item.thumbnailPath)}
                        alt=""
                        loading="lazy"
                        decoding="async"
                      />
                    ) : (
                      <span className="home-approval-fallback" aria-hidden="true" />
                    )}
                    <strong>{item.title || item.encounter?.title || "Highlight"}</strong>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="panel home-guard-card">
        <div>
          <p className="section-label">Tippy Guard</p>
          <strong>{guardLine}</strong>
          {guardVerified ? (
            <p className="lede">Resource protection stays on while you create.</p>
          ) : (
            <p className="lede">
              {guard?.criticalPressure
                ? "Tippy paused intensive work to protect this PC."
                : "Open Settings for protection details."}
            </p>
          )}
        </div>
        <button type="button" className="ghost" onClick={onOpenGuard}>
          View Tippy Guard
        </button>
      </section>
    </section>
  );
}

export function CreateCard({
  onCreate,
}: {
  onCreate: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (isSaving) return;
    const trimmed = name.trim();
    if (!trimmed) {
      await onCreate("");
      return;
    }
    setIsSaving(true);
    try {
      await onCreate(trimmed);
      setName("");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <form className="panel home-focus" onSubmit={(event) => void submit(event)}>
      <p className="section-label">Projects</p>
      <p className="focus-title">New project name</p>
      <label htmlFor="project-name" className="focus-label">
        Name
      </label>
      <input
        id="project-name"
        data-testid="new-project-name"
        value={name}
        placeholder="Project name"
        maxLength={80}
        onChange={(event) => setName(event.target.value)}
      />
      <button
        type="button"
        className="primary"
        data-testid="create-project"
        disabled={isSaving}
        onClick={(event) => void submit(event)}
      >
        Create project
      </button>
    </form>
  );
}

export function ProjectList({
  projects,
  onOpen,
}: {
  projects: ProjectCard[];
  onOpen: (projectId: string) => void;
}) {
  return (
    <div className="project-list">
      <div className="recent-head">
        <p className="section-label">Projects</p>
        <span className="recent-count">
          {projects.length === 0
            ? "0 projects"
            : `${projects.length} project${projects.length === 1 ? "" : "s"}`}
        </span>
      </div>
      {projects.length === 0 ? (
        <p className="empty">No projects yet.</p>
      ) : (
        <ul className="recent-list">
          {projects.map((project) => (
            <li key={project.projectId}>
              <button
                type="button"
                className="project-card"
                onClick={() => onOpen(project.projectId)}
              >
                <span className="project-mark" aria-hidden="true" />
                <strong>{project.name}</strong>
                <span>
                  {project.error
                    ? project.error
                    : `${project.mediaCount} video${project.mediaCount === 1 ? "" : "s"}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
