import { FormEvent, useState } from "react";

import type { ProjectCard } from "../types";

interface HomeViewProps {
  projects: ProjectCard[];
  accountLabel: string;
  onCreate: (name: string) => Promise<void>;
  onOpen: (projectId: string) => void;
  onOpenProjects: () => void;
  onOpenApprovals: () => void;
  onOpenStreamReady: () => void;
  onOpenHighlights: () => void;
  onAskTippy: (text: string) => Promise<string>;
}

export function HomeView({
  projects,
  accountLabel,
  onCreate,
  onOpen,
  onOpenProjects,
  onOpenApprovals,
  onOpenStreamReady,
  onOpenHighlights,
}: HomeViewProps) {
  const projectCount = projects.length;
  return (
    <section className="home-board" data-testid="home-board">
      <header className="home-dash-head home-widget">
        <p className="section-label">Home</p>
        <h1>Creator dashboard</h1>
        <p className="lede">
          Open projects, review approvals, check StreamReady, and continue AI
          Highlights. Local account: {accountLabel}.
        </p>
      </header>
      <div className="home-dash-tiles" aria-label="Creator destinations">
        <button
          type="button"
          className="home-dash-tile"
          data-testid="dash-projects"
          onClick={onOpenProjects}
        >
          <span className="section-label">Projects</span>
          <strong>{projectCount}</strong>
          <span>{projectCount === 1 ? "project" : "projects"}</span>
        </button>
        <button
          type="button"
          className="home-dash-tile"
          data-testid="dash-approvals"
          onClick={onOpenApprovals}
        >
          <span className="section-label">Approvals</span>
          <strong>Review</strong>
          <span>Clip approval queue</span>
        </button>
        <button
          type="button"
          className="home-dash-tile"
          data-testid="dash-streamready"
          onClick={onOpenStreamReady}
        >
          <span className="section-label">StreamReady</span>
          <strong>Live</strong>
          <span>Capture readiness</span>
        </button>
        <button
          type="button"
          className="home-dash-tile"
          data-testid="dash-highlights"
          onClick={onOpenHighlights}
        >
          <span className="section-label">AI Highlights</span>
          <strong>Moments</strong>
          <span>Detected clips</span>
        </button>
      </div>
      <div className="home-widget home-projects">
        <ProjectList projects={projects} onOpen={onOpen} />
      </div>
      <CreateCard onCreate={onCreate} />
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
    if (isSaving) {
      return;
    }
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
    <form
      className="home-widget home-focus"
      onSubmit={(event) => void submit(event)}
    >
      <p className="section-label">Start</p>
      <p className="focus-title">New project</p>
      <label htmlFor="project-name" className="focus-label">
        Project name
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
        className="focus-play"
        data-testid="create-project"
        disabled={isSaving}
        aria-label="New Project"
        onClick={(event) => void submit(event)}
      >
        <span className="focus-play-icon" aria-hidden="true" />
      </button>
      <p className="focus-caption">Create a local project</p>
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
                    : `${project.mediaCount} video${
                        project.mediaCount === 1 ? "" : "s"
                      }`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
