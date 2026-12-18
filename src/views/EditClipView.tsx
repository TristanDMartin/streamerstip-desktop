import { EditorBoard } from "../components/EditorBoard";
import { StudioStartupErrorBoundary } from "../components/StudioStartupRecovery";
import { TippyMascot } from "../components/TippyMascot";
import {
  IconCapture,
  IconChat,
  IconProjects,
  IconSparkles,
  IconUpload,
} from "../components/Icons";
import type { AssemblyLayout, EngineIdentity, Project, ProjectCard, TimelineEdit } from "../types";

interface EditClipViewProps {
  project: Project | null;
  projects: ProjectCard[];
  previewOrigin: string;
  dataDir?: string;
  engineIdentity?: EngineIdentity | null;
  onOpen: (projectId: string) => void;
  onEdit: (edit: TimelineEdit) => Promise<void>;
  onRequestPreviewWindow?: (mediaId: string, startMs?: number, prefetch?: boolean) => Promise<void>;
  onRequestPlaybackProxy?: (mediaId: string) => Promise<void>;
  onFindAiHighlights?: () => Promise<void>;
  onResumeAnalysis?: () => Promise<void>;
  onExportAssembly: (
    orientation: "horizontal" | "vertical",
    settings: AssemblyLayout,
    previewOnly?: boolean,
  ) => Promise<Project>;
  onImport?: () => Promise<void>;
  onBrowseFiles?: () => void;
  onConnectObs?: () => void;
}

const AI_FEATURES = [
  {
    id: "auto-layout",
    title: "Auto Layout",
    detail: "Cycle safe vertical layouts after import.",
    tone: "purple",
    supported: true,
  },
  {
    id: "ripple-delete",
    title: "Ripple Delete",
    detail: "Remove a clip and close the gap.",
    tone: "blue",
    supported: true,
  },
  {
    id: "text-overlay",
    title: "Text Overlay",
    detail: "Place on-screen text on the timeline.",
    tone: "teal",
    supported: true,
  },
  {
    id: "auto-edit",
    title: "Auto Edit",
    detail: "Not available in this Preview.",
    tone: "sky",
    supported: false,
  },
  {
    id: "censor",
    title: "Censor",
    detail: "Not available in this Preview.",
    tone: "more",
    supported: false,
  },
] as const;

const RAIL_TOOLS = [
  { id: "ai", label: "AI", supported: true },
  { id: "captions", label: "Captions", supported: true },
  { id: "layouts", label: "Layouts", supported: true },
] as const;

export function EditClipView({
  project,
  previewOrigin,
  dataDir = "",
  engineIdentity = null,
  onEdit,
  onRequestPreviewWindow,
  onRequestPlaybackProxy,
  onFindAiHighlights,
  onResumeAnalysis,
  onExportAssembly,
  onBrowseFiles,
  onConnectObs,
}: EditClipViewProps) {
  return (
    <section className="workspace edit-clip-view edit-clip-fidelity" data-testid="edit-clip-view">
      {project ? (
        <StudioStartupErrorBoundary scope="editor">
          <EditorBoard
            key={project.projectId}
            project={project}
            previewOrigin={previewOrigin}
            dataDir={dataDir}
            onEdit={onEdit}
            onRequestPreviewWindow={onRequestPreviewWindow}
            onRequestPlaybackProxy={onRequestPlaybackProxy}
            onFindAiHighlights={onFindAiHighlights}
            onResumeAnalysis={onResumeAnalysis}
            onExportAssembly={onExportAssembly}
            engineIdentity={engineIdentity}
            studio
          />
        </StudioStartupErrorBoundary>
      ) : (
        <EmptyStudioBoard onBrowseFiles={onBrowseFiles} onConnectObs={onConnectObs} />
      )}
    </section>
  );
}

function EmptyStudioBoard({
  onBrowseFiles,
  onConnectObs,
}: {
  onBrowseFiles?: () => void;
  onConnectObs?: () => void;
}) {
  return (
    <div className="panel editor edit-clip-studio fidelity-board" data-testid="editor">
      <div className="fidelity-body">
        <div className="fidelity-main">
          <div className="fidelity-upper">
            <div className="fidelity-preview-stack">
              <div className="edit-clip-previews">
                <div className="edit-preview-pane horizontal">
                  <div className="preview-frame-h edit-preview-empty edit-preview-import">
                    <p className="empty">Import a video to get started.</p>
                    <div className="edit-empty-actions">
                      <button
                        type="button"
                        className="primary"
                        data-testid="home-browse-files"
                        onClick={() => onBrowseFiles?.()}
                      >
                        <IconUpload />
                        Browse Files
                      </button>
                      <button
                        type="button"
                        className="ghost"
                        data-testid="home-connect-obs"
                        onClick={() => onConnectObs?.()}
                      >
                        <IconCapture />
                        Connect OBS
                      </button>
                    </div>
                  </div>
                </div>
                <div className="edit-preview-pane vertical">
                  <div className="preview-frame-v edit-preview-empty edit-preview-vertical-idle">
                    <span className="edit-preview-idle-label">9:16</span>
                    <p className="empty">Vertical preview</p>
                  </div>
                </div>
              </div>
              <div className="preview-controls-bar">
                <button type="button" className="ghost" disabled>
                  + Add Crop
                </button>
                <label className="snap-toggle">
                  <input type="checkbox" disabled /> Snap
                </label>
                <div className="aspect-presets" role="group" aria-label="Aspect ratio">
                  {["16:9", "9:16", "1:1", "4:5"].map((ratio) => (
                    <button
                      key={ratio}
                      type="button"
                      className={ratio === "16:9" ? "ghost on" : "ghost"}
                      disabled
                    >
                      {ratio}
                    </button>
                  ))}
                </div>
                <div className="playback-cluster">
                  <button type="button" className="ghost icon-button" disabled aria-label="Play">
                    ▶
                  </button>
                  <span>00:00 / 00:00</span>
                  <input type="range" min={0} max={100} defaultValue={80} disabled aria-label="Volume" />
                  <button type="button" className="ghost icon-button" disabled aria-label="Fullscreen">
                    ⛶
                  </button>
                </div>
              </div>
            </div>
            <aside className="ai-inspector" aria-label="Studio tools">
              <p className="section-label">
                <IconSparkles /> Studio tools
              </p>
              <p className="ai-inspector-lede">Local studio helpers — not AI Director analysis.</p>
              <div className="ai-feature-cards ai-feature-grid">
                {AI_FEATURES.map((feature) => (
                  <button
                    key={feature.id}
                    type="button"
                    className={`ai-feature-card ${feature.tone}`}
                    disabled
                    title={
                      feature.supported
                        ? "Import a video to use this action"
                        : "Not available in this build"
                    }
                  >
                    <strong>{feature.title}</strong>
                    <span>{feature.detail}</span>
                  </button>
                ))}
              </div>
            </aside>
          </div>
          <div
            className="timeline-resize-handle"
            aria-hidden="true"
            title="Drag to resize timeline"
          />
          <div className="fidelity-timeline-span">
            <div className="editor-tools studio-timeline-tools">
              <button type="button" className="primary" disabled>
                Split
              </button>
              <button type="button" className="primary" disabled>
                Trim
              </button>
              <button type="button" className="ghost" disabled>
                Delete
              </button>
              <label className="timeline-zoom-label">
                Zoom
                <input
                  aria-label="Timeline zoom"
                  type="range"
                  min={100}
                  max={400}
                  defaultValue={100}
                  disabled
                />
              </label>
            </div>
            <div className="timeline-ruler" aria-hidden="true">
              {["0s", "8s", "16s", "24s", "32s", "40s"].map((mark) => (
                <span key={mark}>{mark}</span>
              ))}
            </div>
            <div className="timeline-scroll" data-testid="timeline">
              <div className="timeline">
                {["Text / Overlays", "Camera", "Captions", "Audio", "Main Video"].map((label) => (
                  <div className="track sample-track" key={label}>
                    <span className="track-meta">
                      <button type="button" className="ghost track-icon" disabled aria-label="Visibility">
                        ◉
                      </button>
                      <button type="button" className="ghost track-icon" disabled aria-label="Lock">
                        ▣
                      </button>
                      {label}
                    </span>
                    <div className="track-lane">
                      <span className="empty-track-hint">Empty</span>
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
          {RAIL_TOOLS.map((tool) => (
            <button
              key={tool.id}
              type="button"
              className={tool.id === "ai" ? "ghost rail-tool on" : "ghost rail-tool"}
              disabled={tool.id !== "ai"}
              title={tool.label}
            >
              {tool.id === "ai" ? <IconSparkles /> : tool.id === "captions" ? <IconChat /> : <IconProjects />}
              <span>{tool.label}</span>
            </button>
          ))}
          <div className="rail-spacer" />
          <button type="button" className="ghost rail-tool" disabled title="Save">
            <span className="rail-glyph">💾</span>
            <span>Save</span>
          </button>
          <button type="button" className="ghost rail-tool" disabled title="Export">
            <span className="rail-glyph">↥</span>
            <span>Export</span>
          </button>
        </aside>
      </div>
    </div>
  );
}
