import { EditorBoard } from "../components/EditorBoard";
import type { AssemblyLayout, Project, ProjectCard, TimelineEdit } from "../types";

interface EditClipViewProps {
  project: Project | null;
  projects: ProjectCard[];
  previewOrigin: string;
  onOpen: (projectId: string) => void;
  onEdit: (edit: TimelineEdit) => Promise<void>;
  onExportAssembly: (
    orientation: "horizontal" | "vertical",
    settings: AssemblyLayout,
    previewOnly?: boolean,
  ) => Promise<void>;
  onImport?: () => Promise<void>;
}

export function EditClipView({
  project,
  projects,
  previewOrigin,
  onOpen,
  onEdit,
  onExportAssembly,
  onImport,
}: EditClipViewProps) {
  if (!project) {
    return (
      <section className="workspace edit-clip-empty" data-testid="edit-clip-view">
        <div className="panel empty-destination">
          <p className="eyebrow">Edit Clip</p>
          <h1>Open a project to edit</h1>
          <p className="lede">
            The professional workspace needs a project with media. Pick a recent
            project or create one from Home, then return here.
          </p>
          {onImport ? (
            <p className="notice">Import stays available after a project is open.</p>
          ) : null}
          <ul className="edit-clip-project-list">
            {projects.length === 0 ? (
              <li className="empty">No projects yet.</li>
            ) : (
              projects.map((item) => (
                <li key={item.projectId}>
                  <button
                    type="button"
                    className="project-card"
                    onClick={() => onOpen(item.projectId)}
                  >
                    <strong>{item.name}</strong>
                    <span>{item.updatedAt}</span>
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>
      </section>
    );
  }

  return (
    <section className="workspace edit-clip-view" data-testid="edit-clip-view">
      <header className="edit-clip-page-head">
        <div>
          <p className="eyebrow">Edit Clip</p>
          <h1 data-testid="edit-clip-title">{project.name}</h1>
        </div>
        {onImport ? (
          <button type="button" className="primary" onClick={() => void onImport()}>
            Import video
          </button>
        ) : null}
      </header>
      <EditorBoard
        key={project.projectId}
        project={project}
        previewOrigin={previewOrigin}
        onEdit={onEdit}
        onExportAssembly={onExportAssembly}
        studio
      />
    </section>
  );
}
