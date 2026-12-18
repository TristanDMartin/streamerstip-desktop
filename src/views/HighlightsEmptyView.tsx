interface HighlightsEmptyViewProps {
  onNewProject: () => void;
  onOpenProjects: () => void;
}

export function HighlightsEmptyView({
  onNewProject,
  onOpenProjects,
}: HighlightsEmptyViewProps) {
  return (
    <section className="workspace" data-testid="highlights-empty">
      <div className="panel empty-destination">
        <p className="eyebrow">Highlights</p>
        <h1>Playable clips appear after processing</h1>
        <p className="lede">
          Import a recording and let Tippy find highlights. Finished analysis
          opens a gallery of vertical and horizontal clips.
        </p>
        <div className="new-project-actions">
          <button type="button" className="primary" onClick={onNewProject}>
            New Project
          </button>
          <button type="button" className="ghost" onClick={onOpenProjects}>
            Open Projects
          </button>
        </div>
      </div>
    </section>
  );
}
