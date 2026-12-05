import { EditorBoard } from "../components/EditorBoard";
import { TippyMascot } from "../components/TippyMascot";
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

const AI_FEATURES = [
  {
    id: "auto-edit",
    title: "Auto Edit",
    detail: "Let Tippy cut, caption, and style your clip.",
    tone: "hero",
    supported: false,
  },
  {
    id: "auto-layout",
    title: "Auto Layout",
    detail: "Best format for each platform.",
    tone: "purple",
    supported: true,
  },
  {
    id: "remove-silence",
    title: "Remove Silence",
    detail: "Cut dead air & keep the action.",
    tone: "blue",
    supported: true,
  },
  {
    id: "title-hook",
    title: "Title Hook",
    detail: "Generate attention-grabbing titles.",
    tone: "teal",
    supported: true,
  },
  {
    id: "censor",
    title: "Censor Bad Words",
    detail: "Automatically blur or bleep profanity.",
    tone: "sky",
    supported: false,
  },
  {
    id: "more-ai",
    title: "More AI Tools",
    detail: "Audio cleanup, highlights, transcripts, and more.",
    tone: "more",
    supported: false,
  },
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
    <section className="workspace edit-clip-view edit-clip-fidelity" data-testid="edit-clip-view">
      <header className="edit-clip-page-head">
        <div>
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
    <div className="panel editor edit-clip-studio fidelity-board" data-testid="editor">
      <div className="fidelity-body">
        <div className="fidelity-main">
          <div className="fidelity-upper">
            <div className="fidelity-preview-stack">
              <div className="edit-clip-previews">
                <div className="edit-preview-pane horizontal">
                  <div className="preview-frame-h edit-preview-empty">
                    <div className="crop-box facecam" aria-hidden="true"><span>Facecam</span></div>
                    <div className="crop-box gameplay" aria-hidden="true"><span>Gameplay</span></div>
                    <p className="empty">Import a recording to preview source.</p>
                  </div>
                </div>
                <div className="edit-preview-pane vertical">
                  <div className="preview-frame-v edit-preview-empty">
                    <div className="vertical-stack-preview" aria-hidden="true">
                      <div className="vertical-facecam-slot">Facecam</div>
                      <div className="vertical-gameplay-slot">Gameplay</div>
                      <p className="vertical-caption-slot">Captions appear here</p>
                    </div>
                  </div>
                </div>
              </div>
              <div className="preview-controls-bar">
                <button type="button" className="ghost" disabled>+ Add Crop</button>
                <label className="snap-toggle"><input type="checkbox" disabled /> Snap</label>
                <div className="aspect-presets" role="group" aria-label="Aspect ratio">
                  {["16:9", "9:16", "1:1", "4:5"].map((ratio) => (
                    <button key={ratio} type="button" className={ratio === "16:9" ? "ghost on" : "ghost"} disabled>
                      {ratio}
                    </button>
                  ))}
                </div>
                <div className="playback-cluster">
                  <button type="button" className="ghost" disabled>Play</button>
                  <span>00:00 / 00:00</span>
                </div>
              </div>
            </div>
            <aside className="ai-inspector" aria-label="AI Features">
              <p className="section-label">AI Features</p>
              <p className="ai-inspector-lede">Edit faster, look better, and create more with Tippy.</p>
              <div className="ai-feature-cards">
                {AI_FEATURES.map((feature) => (
                  <button
                    key={feature.id}
                    type="button"
                    className={`ai-feature-card ${feature.tone}`}
                    disabled
                    title={
                      feature.supported
                        ? "Open a project with media to use this action"
                        : "Not wired in this build"
                    }
                  >
                    <strong>{feature.title}</strong>
                    <span>{feature.detail}</span>
                  </button>
                ))}
              </div>
            </aside>
          </div>
          <div className="fidelity-timeline-span">
            <div className="editor-tools studio-timeline-tools">
              <button type="button" className="primary" disabled>Split</button>
              <button type="button" className="primary" disabled>Trim</button>
              <button type="button" className="ghost" disabled>Delete</button>
              <button type="button" className="ghost" disabled>Duplicate</button>
              <label className="timeline-zoom-label">
                Zoom
                <input aria-label="Timeline zoom" type="range" min={100} max={400} defaultValue={100} disabled />
              </label>
            </div>
            <div className="timeline-ruler" aria-hidden="true">
              {["0s", "8s", "16s", "24s", "32s", "40s"].map((mark) => (
                <span key={mark}>{mark}</span>
              ))}
            </div>
            <div className="timeline-scroll" data-testid="timeline">
              <div className="timeline">
                {[
                  { label: "Text / Stickers", tone: "overlay", sample: "Title hook" },
                  { label: "Video", tone: "video", sample: "Stream clip" },
                  { label: "Captions", tone: "captions", sample: "Edit captions" },
                  { label: "Main", tone: "main", sample: "Thumbnails after import" },
                ].map((track) => (
                  <div className={`track sample-track tone-${track.tone}`} key={track.label}>
                    <span className="track-meta">
                      <button type="button" className="ghost track-icon" disabled aria-label="Visibility">◉</button>
                      <button type="button" className="ghost track-icon" disabled aria-label="Lock">▣</button>
                      {track.label}
                    </span>
                    <div className="track-lane">
                      <em className={`sample-clip tone-${track.tone}`}>{track.sample}</em>
                      {track.tone === "overlay" ? (
                        <em className="sample-clip tone-sticker">Sticker</em>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="edit-clip-mascot" aria-hidden="true">
              <TippyMascot mood="idle" size="md" />
            </div>
          </div>
        </div>
        <aside className="edit-utility-rail" aria-label="Contextual tools">
          {["AI", "Captions", "Layouts", "Elements", "Effects", "Brand"].map((label) => (
            <button key={label} type="button" className="ghost" disabled title={label}>
              {label.slice(0, 2)}
            </button>
          ))}
        </aside>
      </div>
    </div>
  );
}
