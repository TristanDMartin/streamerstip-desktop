import { convertFileSrc } from "@tauri-apps/api/core";
import { FormEvent, useEffect, useMemo, useState } from "react";

import { TippyMascot } from "../components/TippyMascot";
import { IconSparkles, IconUpload } from "../components/Icons";
import { listLibrary } from "../api";
import {
  creatorProjectName,
  homeHighlightCounts,
  projectThumbnailPath,
  recentHomeClips,
  visibleCreatorProjects,
} from "../lib/creatorProjects";
import { formatWhen } from "../lib/format";
import { isJobActive, summarizeProjectJobs } from "../lib/processingStages";
import type { JobListItem, LibraryItem, ProjectCard } from "../types";

interface HomeViewProps {
  projects: ProjectCard[];
  jobs: JobListItem[];
  onOpen: (projectId: string) => void;
  onOpenProjects: () => void;
  onOpenHighlights: () => void;
  onNewProject: () => void;
  onImportVideo: () => void;
  onViewProgress: (projectId: string) => void;
}

export function HomeView({
  projects,
  jobs,
  onOpen,
  onOpenProjects,
  onOpenHighlights,
  onImportVideo,
  onViewProgress,
}: HomeViewProps) {
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const creatorProjects = useMemo(
    () => visibleCreatorProjects(projects),
    [projects],
  );
  const recentProjects = useMemo(
    () =>
      [...creatorProjects]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 6),
    [creatorProjects],
  );
  const counts = useMemo(() => homeHighlightCounts(libraryItems), [libraryItems]);
  const recentClips = useMemo(() => recentHomeClips(libraryItems), [libraryItems]);

  useEffect(() => {
    let active = true;
    void listLibrary()
      .then((catalog) => {
        if (active) {
          setLibraryItems(catalog.items ?? []);
          setLibraryError(null);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setLibraryItems([]);
          setLibraryError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <section className="home-official" data-testid="home-board">
      <header className="home-welcome">
        <div>
          <h1>Welcome to Tippy Studio</h1>
          <p className="lede">Add a recording, then watch playable highlights.</p>
        </div>
        <div className="home-welcome-mascot" aria-hidden="true">
          <TippyMascot mood="idle" size="hero" variant="body" />
        </div>
      </header>

      {libraryError ? (
        <p className="banner" data-testid="home-error">
          {libraryError}
        </p>
      ) : null}

      <section className="home-action-cards home-action-primary" aria-label="Add content">
        <button
          type="button"
          className="home-feature-card tone-import"
          data-testid="home-import-video"
          onClick={onImportVideo}
        >
          <span className="home-feature-icon" aria-hidden="true">
            <IconUpload />
          </span>
          <strong>Add content</strong>
          <span className="home-feature-sub">
            Import a recording. Tippy finds highlights in the background.
          </span>
        </button>
      </section>

      <section className="home-count-row home-count-compact" aria-label="Creator overview">
        <button type="button" className="home-count-card accent-highlights" onClick={onOpenHighlights}>
          <span className="home-count-icon" aria-hidden="true">
            <IconSparkles />
          </span>
          <span className="section-label">Recommended</span>
          <strong data-testid="home-recommended-count">{counts.recommended}</strong>
        </button>
        <button type="button" className="home-count-card accent-projects" onClick={onOpenHighlights}>
          <span className="section-label">Needs Review</span>
          <strong data-testid="home-review-count">{counts.needsReview}</strong>
        </button>
      </section>

      <section className="panel home-section home-section-compact">
        <div className="home-section-head">
          <h2>Recent Projects</h2>
          <button type="button" className="text-button" onClick={onOpenProjects}>
            View All
          </button>
        </div>
        {recentProjects.length === 0 ? (
          <div className="home-empty home-empty-compact" data-testid="home-empty-projects">
            <strong>Add your first recording</strong>
            <p>Import a recording and let Tippy find your best moments.</p>
            <button type="button" className="primary" onClick={onImportVideo}>
              Add content
            </button>
          </div>
        ) : (
          <ul className="home-project-grid">
            {recentProjects.map((project) => {
              const summary = summarizeProjectJobs(
                project.projectId,
                project.name,
                project.name,
                jobs,
              );
              const thumb = projectThumbnailPath(project.projectId, libraryItems);
              const status = project.error
                ? "Needs attention"
                : summary.tone === "complete"
                  ? "Ready to review"
                  : summary.active || summary.tone === "paused"
                    ? `${summary.statusLabel}${
                        summary.percent == null ? "" : ` · ${summary.percent}%`
                      }`
                    : "Ready";
              return (
                <li key={project.projectId}>
                  <button
                    type="button"
                    className="home-project-tile"
                    onClick={() => {
                      const active = jobs.find(
                        (job) =>
                          job.projectId === project.projectId &&
                          (isJobActive(job.state) || job.state === "paused"),
                      );
                      if (active) onViewProgress(project.projectId);
                      else onOpen(project.projectId);
                    }}
                  >
                    <span className="home-project-thumb" aria-hidden="true">
                      {thumb ? <img src={convertFileSrc(thumb)} alt="" /> : null}
                    </span>
                    <strong>{creatorProjectName(project, libraryItems)}</strong>
                    <span>
                      {formatWhen(project.updatedAt)} · {status}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {recentClips.length > 0 ? (
        <section className="panel home-section home-section-compact" data-testid="home-recent-clips">
          <div className="home-section-head">
            <h2>Recent clips</h2>
            <button type="button" className="text-button" onClick={onOpenHighlights}>
              Highlights
            </button>
          </div>
          <ul className="home-project-grid">
            {recentClips.map((clip) => (
              <li key={clip.id}>
                <button
                  type="button"
                  className="home-project-tile"
                  onClick={onOpenHighlights}
                >
                  <span className="home-project-thumb" aria-hidden="true">
                    {clip.thumbnailPath ? (
                      <img src={convertFileSrc(clip.thumbnailPath)} alt="" />
                    ) : null}
                  </span>
                  <strong>{clip.title}</strong>
                  <span>Recommended</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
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
