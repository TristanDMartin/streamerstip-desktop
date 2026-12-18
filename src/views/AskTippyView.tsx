import { TippyRail } from "../components/TippyRail";
import {
  interpretAskTippyCommand,
  messageForAskTippyCommand,
} from "../lib/askTippyCommands";

interface AskTippyViewProps {
  onOpenHome: () => void;
  onOpenHighlights: () => void;
  onNewProject: () => void;
}

export function AskTippyView({
  onOpenHome,
  onOpenHighlights,
  onNewProject,
}: AskTippyViewProps) {
  return (
    <section className="workspace" data-testid="ask-tippy-board">
      <header className="new-project-head">
        <p className="eyebrow">Ask Tippy</p>
        <h1>Creative assistance</h1>
        <p className="lede">
          Ask for highlights, a new project, or help reviewing clips. Chat is
          not pinned beside the workspace.
        </p>
      </header>
      <TippyRail
        onSubmit={async (text) => {
          const command = interpretAskTippyCommand(text);
          return (
            messageForAskTippyCommand(command) ??
            "Tippy is not connected yet."
          );
        }}
      />
      <div className="new-project-actions">
        <button type="button" className="primary" onClick={onOpenHighlights}>
          Open Highlights
        </button>
        <button type="button" className="ghost" onClick={onOpenHome}>
          Open Home
        </button>
        <button type="button" className="ghost" onClick={onNewProject}>
          New Project
        </button>
      </div>
    </section>
  );
}
