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

function claimLabel(value: boolean | null | undefined, yes: string, no: string): string {
  if (value == null) return "Not verified";
  return value ? yes : no;
}

export function EmergencyPausePopup({
  state,
  onResumeSafeMode,
  onKeepPaused,
  onViewDiagnostics,
}: EmergencyPausePopupProps) {
  if (!state.visible) return null;
  const pending = state.actionPhase === "pending";
  const resumeDisabled = pending || !state.canResumeSafeMode;
  return (
    <div
      className="tippy-emergency-overlay"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="tippy-emergency-title"
      data-testid="tippy-emergency-popup"
    >
      <div className="panel tippy-emergency-card">
        <p className="eyebrow">Tippy Guard</p>
        <h2 id="tippy-emergency-title">{TIPPY_GUARD_EMERGENCY_TITLE}</h2>
        {state.protectionSource === "fallback" ? (
          <p className="notice" data-testid="tippy-emergency-fallback-warn" role="status">
            Showing local pressure readings only. Backend Tippy Guard did not verify worker
            termination — do not treat this as fully protected.
          </p>
        ) : null}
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
              {claimLabel(state.processingStopped, "Yes", "No")}
            </dd>
          </div>
          <div>
            <dt>Workers terminated</dt>
            <dd data-testid="tippy-emergency-workers">
              {claimLabel(state.workersTerminated, "Verified dead", "Still running / not verified dead")}
            </dd>
          </div>
          <div>
            <dt>Checkpoint</dt>
            <dd data-testid="tippy-emergency-checkpoint">
              {claimLabel(state.checkpointExists, "Available", "None verified")}
            </dd>
          </div>
          <div>
            <dt>Source recording</dt>
            <dd data-testid="tippy-emergency-source">
              {state.sourceRecordingStatus ?? "Not verified"}
            </dd>
          </div>
          <div>
            <dt>Recovery</dt>
            <dd data-testid="tippy-emergency-recovery">
              {state.recoveryState ?? "Not verified"}
            </dd>
          </div>
        </dl>
        {state.actionMessage ? (
          <p
            className={
              state.actionPhase === "failure"
                ? "notice tippy-emergency-action-fail"
                : state.actionPhase === "success"
                  ? "notice tippy-emergency-action-ok"
                  : "notice"
            }
            data-testid="tippy-emergency-action-status"
            role="status"
          >
            {state.actionMessage}
          </p>
        ) : null}
        <div className="tippy-emergency-actions">
          <button
            type="button"
            className="primary"
            data-testid="tippy-emergency-resume-safe"
            disabled={resumeDisabled}
            title={
              state.canResumeSafeMode
                ? "Resume intensive work in Streaming Safe limits after Tippy Guard admission"
                : "Unavailable while restart-loop protection is active"
            }
            onClick={onResumeSafeMode}
          >
            {pending && state.actionMessage?.startsWith("Resuming")
              ? "Resuming…"
              : "Resume in Safe Mode"}
          </button>
          <button
            type="button"
            className="ghost"
            data-testid="tippy-emergency-keep-paused"
            disabled={pending}
            onClick={onKeepPaused}
          >
            {pending && state.actionMessage?.startsWith("Keeping")
              ? "Keeping paused…"
              : "Keep Paused"}
          </button>
          <button
            type="button"
            className="ghost"
            data-testid="tippy-emergency-diagnostics"
            disabled={pending}
            onClick={onViewDiagnostics}
          >
            View System Diagnostics
          </button>
        </div>
      </div>
    </div>
  );
}
