import {
  TIPPY_GUARD_EMERGENCY_TITLE,
  type EmergencyPauseState,
} from "../lib/tippyGuard";

interface EmergencyPausePopupProps {
  state: EmergencyPauseState;
  onResumeSafeMode: () => void;
  onKeepPaused: () => void;
  onViewDiagnostics: () => void;
}

export function EmergencyPausePopup({
  state,
  onResumeSafeMode,
  onKeepPaused,
  onViewDiagnostics,
}: EmergencyPausePopupProps) {
  if (!state.visible) return null;
  return (
    <div className="tippy-emergency-overlay" role="alertdialog" aria-modal="true" aria-labelledby="tippy-emergency-title" data-testid="tippy-emergency-popup">
      <div className="panel tippy-emergency-card">
        <p className="eyebrow">Tippy Guard</p>
        <h2 id="tippy-emergency-title">{TIPPY_GUARD_EMERGENCY_TITLE}</h2>
        <dl className="facts tippy-emergency-facts">
          <div>
            <dt>Issue</dt>
            <dd data-testid="tippy-emergency-issue">{state.issue ?? "Waiting for a verified reading"}</dd>
          </div>
          <div>
            <dt>Project</dt>
            <dd data-testid="tippy-emergency-project">{state.projectName ?? "Not verified"}</dd>
          </div>
          <div>
            <dt>Stage</dt>
            <dd data-testid="tippy-emergency-stage">{state.stage ?? "Not verified"}</dd>
          </div>
          <div>
            <dt>Last verified progress</dt>
            <dd data-testid="tippy-emergency-progress">
              {state.lastVerifiedProgress == null
                ? "Not verified"
                : `${state.lastVerifiedProgress}%`}
            </dd>
          </div>
          <div>
            <dt>Processing stopped</dt>
            <dd data-testid="tippy-emergency-stopped">
              {state.processingStopped == null
                ? "Not verified"
                : state.processingStopped
                  ? "Yes"
                  : "No"}
            </dd>
          </div>
          <div>
            <dt>Checkpoint</dt>
            <dd data-testid="tippy-emergency-checkpoint">
              {state.checkpointExists == null
                ? "Not verified"
                : state.checkpointExists
                  ? "Available"
                  : "None verified"}
            </dd>
          </div>
          <div>
            <dt>Source recording</dt>
            <dd data-testid="tippy-emergency-source">
              {state.sourceRecordingStatus ?? "Not verified"}
            </dd>
          </div>
        </dl>
        <div className="tippy-emergency-actions">
          <button
            type="button"
            className="primary"
            data-testid="tippy-emergency-resume-safe"
            disabled={!state.canResumeSafeMode}
            title={
              state.canResumeSafeMode
                ? "Resume intensive work in Streaming Safe / Lightweight limits"
                : "Unavailable while Tippy Guard reports unsafe pressure"
            }
            onClick={onResumeSafeMode}
          >
            Resume in Safe Mode
          </button>
          <button
            type="button"
            className="ghost"
            data-testid="tippy-emergency-keep-paused"
            onClick={onKeepPaused}
          >
            Keep Paused
          </button>
          <button
            type="button"
            className="ghost"
            data-testid="tippy-emergency-diagnostics"
            onClick={onViewDiagnostics}
          >
            View System Diagnostics
          </button>
        </div>
      </div>
    </div>
  );
}
