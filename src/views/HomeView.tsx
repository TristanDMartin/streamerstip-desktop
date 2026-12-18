import { FormEvent, useEffect, useMemo, useState } from "react";

import { TippyMascot } from "../components/TippyMascot";
import {
  IconProjects,
  IconSparkles,
  IconUpload,
} from "../components/Icons";
import { listLibrary } from "../api";
import { formatWhen } from "../lib/format";
import { applyCanonicalMediaContract } from "../lib/highlightDedupe";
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

function highlightCount(items: LibraryItem[]): number {
  return applyCanonicalMediaContract(
    items.filter((item) => item.encounter && !item.trashedAt && !item.missing),
  ).length;
}

function uniqueHighlightsForProject(
  items: LibraryItem[],
  projectId: string,
): number {
  return applyCanonicalMediaContract(
    items.filter(
      (item) =>
        item.projectId === projectId &&
        item.encounter &&
        !item.trashedAt &&
        !item.missing,
    ),
  ).length;
}

export function HomeView({
  projects,
  jobs,
  onOpen,
  onOpenProjects,
  onOpenHighlights,
  onNewProject,
  onImportVideo,
  onViewProgress,
}: HomeViewProps) {
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const recentProjects = useMemo(
    () =>
      [...projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6),
    [projects],
  );
  const highlightsTotal = useMemo(() => highlightCount(libraryItems), [libraryItems]);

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

      <section className="home-action-cards" aria-label="Add content">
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
            Import a recording. Processing continues if you leave this page.
          </span>
          <em>Import Video</em>
        </button>
        <button
          type="button"
          className="home-feature-card tone-ai"
          data-testid="home-new-project"
          onClick={onNewProject}
        >
          <span className="home-feature-icon" aria-hidden="true">
            <IconProjects />
          </span>
          <strong>New Project</strong>
          <span className="home-feature-sub">
            Start a local project and add a recording when you are ready.
          </span>
          <em>Create</em>
        </button>
      </section>

      <section className="home-count-row" aria-label="Creator overview">
        <button type="button" className="home-count-card accent-projects" onClick={onOpenProjects}>
          <span className="home-count-icon" aria-hidden="true">
            <IconProjects />
          </span>
          <span className="section-label">Projects</span>
          <strong>{projects.length}</strong>
        </button>
        <button type="button" className="home-count-card accent-highlights" onClick={onOpenHighlights}>
          <span className="home-count-icon" aria-hidden="true">
            <IconSparkles />
          </span>
          <span className="section-label">Highlights</span>
          <strong>{highlightsTotal}</strong>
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
            <span className="home-empty-art" aria-hidden="true">
              <IconProjects />
            </span>
            <strong>Create your first project</strong>
            <p>Import a recording and let Tippy find your best moments.</p>
            <button type="button" className="primary" onClick={onNewProject}>
              New Project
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
              const highlightHits = uniqueHighlightsForProject(
                libraryItems,
                project.projectId,
              );
              const status = project.error
                ? "Needs attention"
                : summary.tone === "complete"
                  ? "Completed"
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
                    <span className="home-project-thumb" aria-hidden="true" />
                    <strong>{project.name}</strong>
                    <span>
                      {formatWhen(project.updatedAt)} · {status}
                      {highlightHits > 0
                        ? ` · ${highlightHits} highlight${highlightHits === 1 ? "" : "s"}`
                        : ""}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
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
