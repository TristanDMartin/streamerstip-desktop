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
  onAskTippy?: () => void;
}

const AI_FEATURES = [
  { id: "auto-edit", title: "Auto Edit", detail: "Cut and pace with Tippy", tone: "hero" },
  { id: "auto-layout", title: "Auto Layout", detail: "Best format for each platform", tone: "purple" },
  { id: "remove-silence", title: "Remove Silence", detail: "Cut dead air", tone: "blue" },
  { id: "title-hook", title: "Title Hook", detail: "Generate attention-grabbing titles", tone: "teal" },
  { id: "censor", title: "Censor Bad Words", detail: "Blur or bleep profanity", tone: "sky" },
] as const;

export function EditClipView({
  project,
  projects,
  previewOrigin,
  onOpen,
  onEdit,
  onExportAssembly,
  onImport,
}: EditClipViewProps) {
  return (
    <section className="workspace edit-clip-view tippy-studio-edit" data-testid="edit-clip-view">
      <header className="edit-clip-page-head">
        <div>
          <p className="eyebrow">Studio</p>
          <h1 data-testid="edit-clip-title">Edit Clip</h1>
          <p className="lede">Trim, edit, and enhance your content with Tippy AI.</p>
        </div>
        <div className="edit-clip-head-actions">
          {onImport ? (
            <button type="button" className="ghost" onClick={() => void onImport()} disabled={!project}>
              Import video
            </button>
          ) : null}
          <label className="edit-clip-project-select">
            <span>Project</span>
            <select
              aria-label="Open project"
              value={project?.projectId ?? ""}
              onChange={(event) => {
                if (event.target.value) onOpen(event.target.value);
              }}
            >
              <option value="">Untitled Project</option>
              {projects.map((item) => (
                <option key={item.projectId} value={item.projectId}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>

      {project ? (
        <EditorBoard
          key={project.projectId}
          project={project}
          previewOrigin={previewOrigin}
          onEdit={onEdit}
          onExportAssembly={onExportAssembly}
          studio
        />
      ) : (
        <EmptyStudioBoard />
      )}
    </section>
  );
}

function EmptyStudioBoard() {
  return (
    <div className="panel editor edit-clip-studio" data-testid="editor">
      <div className="edit-clip-stage">
        <div className="edit-clip-previews">
          <div className="edit-preview-pane horizontal">
            <p className="section-label">Source · 16:9</p>
            <div className="editor-stage edit-preview-empty">
              <div className="crop-box facecam" aria-hidden="true">
                <span>Facecam</span>
              </div>
              <div className="crop-box gameplay" aria-hidden="true">
                <span>Gameplay</span>
              </div>
              <p className="empty">Import a recording to preview source.</p>
            </div>
          </div>
          <div className="edit-preview-pane vertical">
            <p className="section-label">Result · 9:16</p>
            <div className="edit-preview-vertical-frame edit-preview-empty">
              <div className="vertical-stack-preview" aria-hidden="true">
                <div className="vertical-facecam-slot">Facecam</div>
                <div className="vertical-gameplay-slot">Gameplay</div>
                <p className="vertical-caption-slot">Captions appear here</p>
              </div>
            </div>
          </div>
        </div>
        <aside className="edit-clip-rail ai-features-panel" aria-label="AI Features">
          <p className="section-label">AI Features</p>
          <div className="ai-feature-cards">
            {AI_FEATURES.map((feature) => (
              <button
                key={feature.id}
                type="button"
                className={`ai-feature-card ${feature.tone}`}
                disabled
                title="Open a project to use this Tippy action"
              >
                <strong>{feature.title}</strong>
                <span>{feature.detail}</span>
              </button>
            ))}
          </div>
          <p className="notice">More AI tools unlock after media is imported.</p>
        </aside>
      </div>

      <div className="editor-tools edit-clip-toolbar studio-timeline-tools">
        <button type="button" className="primary" disabled>Split</button>
        <button type="button" className="primary" disabled>Trim</button>
        <button type="button" className="ghost" disabled>Delete</button>
        <button type="button" className="ghost" disabled>Duplicate</button>
        <span className="editor-keys">16:9 · 9:16 · 1:1 · 4:5</span>
      </div>

      <div className="timeline-scroll empty-timeline" style={{ height: 168 }}>
        <div className="timeline" data-testid="timeline">
          {[
            { label: "Text / Stickers", tone: "overlay" },
            { label: "Video", tone: "video" },
            { label: "Captions", tone: "captions" },
            { label: "Main", tone: "main" },
          ].map((track) => (
            <div className={`track sample-track ${track.tone}`} key={track.label}>
              <span>{track.label}</span>
              <div className="track-lane">
                <em className="sample-clip">{track.tone === "main" ? "Thumbnails appear after import" : "Empty"}</em>
              </div>
            </div>
          ))}
        </div>
      </div>
      <aside className="edit-utility-rail" aria-label="Editor tools">
        {["AI", "Captions", "Layouts", "Elements", "Effects", "Brand"].map((label) => (
          <button key={label} type="button" className="ghost" disabled title={label}>{label[0]}</button>
        ))}
      </aside>
    </div>
  );
}
