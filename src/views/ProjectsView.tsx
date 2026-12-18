import { IconPlus } from "../components/Icons";
import { visibleCreatorProjects } from "../lib/creatorProjects";
import {
  processingHeadline,
  summarizeProjectJobs,
} from "../lib/processingStages";
import type { JobListItem, ProjectCard } from "../types";

interface ProjectsViewProps {
  projects: ProjectCard[];
  jobs: JobListItem[];
  error?: string | null;
  onNewProject: () => void;
  onOpen: (projectId: string) => void;
  onViewProgress: (projectId: string) => void;
  onResume: (projectId: string) => void;
  onFindHighlights?: (projectId: string) => void;
}

function projectToneLabel(
  project: ProjectCard,
  jobs: JobListItem[],
): { tone: string; label: string; percent: number | null; canResume: boolean } {
  const summary = summarizeProjectJobs(
    project.projectId,
    project.name,
    project.name,
    jobs,
  );
  if (project.error) {
    return {
      tone: "failed",
      label: project.error,
      percent: null,
      canResume: false,
    };
  }
  if (summary.tone === "paused" || summary.tone === "cancelled" || summary.tone === "failed") {
    return {
      tone: summary.tone,
      label: summary.statusLabel,
      percent: summary.percent,
      canResume: true,
    };
  }
  if (summary.active) {
    return {
      tone: summary.tone,
      label: `${processingHeadline(summary.tone)} · ${summary.stageLabel}`,
      percent: summary.percent,
      canResume: false,
    };
  }
  if (summary.tone === "complete") {
    return {
      tone: "complete",
      label: "Ready to review",
      percent: 100,
      canResume: false,
    };
  }
  return {
    tone: "ready",
    label: project.mediaCount > 0 ? "Ready" : "Add a recording",
    percent: null,
    canResume: false,
  };
}

export function ProjectsView({
  projects,
  jobs,
  error = null,
  onNewProject,
  onOpen,
  onViewProgress,
  onResume,
  onFindHighlights,
}: ProjectsViewProps) {
  const creatorProjects = visibleCreatorProjects(projects);
  return (
    <section className="workspace" data-testid="projects-board">
      <header className="page-head projects-head">
        <div>
          <p className="eyebrow">Projects</p>
          <h1>Your projects</h1>
          <p className="lede">
            Processing continues if you leave this page. Open highlights when a
            project is ready to review.
          </p>
        </div>
        <button
          type="button"
          className="primary"
          data-testid="projects-new-project"
          onClick={onNewProject}
        >
          <IconPlus />
          New Project
        </button>
      </header>
      {error ? (
        <p className="banner" data-testid="projects-error">
          {error}
        </p>
      ) : null}
      {creatorProjects.length === 0 ? (
        <div className="panel empty-destination" data-testid="projects-empty">
          <h2>No projects yet</h2>
          <p className="lede">Import a recording to start background processing.</p>
          <button type="button" className="primary" onClick={onNewProject}>
            New Project
          </button>
        </div>
      ) : (
        <ul className="projects-status-list" data-testid="projects-status-list">
          {visibleCreatorProjects(projects).map((project) => {
            const status = projectToneLabel(project, jobs);
            return (
              <li key={project.projectId} className="panel projects-status-card">
                <div>
                  <strong>{project.name}</strong>
                  <p data-testid={`projects-status-${project.projectId}`}>
                    {status.label}
                    {status.percent == null ? "" : ` · ${status.percent}%`}
                  </p>
                  {status.percent != null ? (
                    <progress
                      max={100}
                      value={status.percent}
                      data-testid={`projects-progress-${project.projectId}`}
                    />
                  ) : null}
                </div>
                <div className="projects-status-actions">
                  {status.canResume ? (
                    <button
                      type="button"
                      className="primary"
                      data-testid={`projects-resume-${project.projectId}`}
                      onClick={() => onResume(project.projectId)}
                    >
                      Resume
                    </button>
                  ) : null}
                  {status.tone === "running" ||
                  status.tone === "queued" ||
                  status.tone === "paused" ? (
                    <button
                      type="button"
                      className="ghost"
                      data-testid={`projects-progress-open-${project.projectId}`}
                      onClick={() => onViewProgress(project.projectId)}
                    >
                      View progress
                    </button>
                  ) : null}
                  {onFindHighlights &&
                  project.mediaCount > 0 &&
                  status.tone === "ready" ? (
                    <button
                      type="button"
                      className="ghost"
                      data-testid={`projects-find-${project.projectId}`}
                      onClick={() => onFindHighlights(project.projectId)}
                    >
                      Find highlights
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="ghost"
                    data-testid={`projects-open-${project.projectId}`}
                    onClick={() => onOpen(project.projectId)}
                  >
                    {status.tone === "complete" ? "Open Highlights" : "Open"}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
