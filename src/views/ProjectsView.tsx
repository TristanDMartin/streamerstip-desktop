import { IconPlus } from "../components/Icons";
import { ProjectList } from "./HomeView";
import type { ProjectCard } from "../types";

interface ProjectsViewProps {
  projects: ProjectCard[];
  onNewProject: () => void;
  onOpen: (projectId: string) => void;
}

export function ProjectsView({ projects, onNewProject, onOpen }: ProjectsViewProps) {
  return (
    <section className="workspace">
      <header className="page-head projects-head">
        <div>
          <p className="eyebrow">Projects</p>
          <h1>Local projects</h1>
          <p className="lede">Projects stay on this machine. Cloud sync is not connected.</p>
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
      <ProjectList projects={projects} onOpen={onOpen} />
    </section>
  );
}
