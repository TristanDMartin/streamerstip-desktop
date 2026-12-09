import {
  pressureLabel,
  protectionBanner,
  RESOURCE_PROFILE_LABELS,
  RESOURCE_PROFILES,
  type ResourceProfile,
  type TippyGuardSnapshot,
} from "../lib/tippyGuard";

interface TippyGuardPanelProps {
  snapshot: TippyGuardSnapshot | null;
  profile: ResourceProfile;
  onProfileChange: (profile: ResourceProfile) => void;
  onRefresh: () => void;
  onOpenDiagnostics?: () => void;
  simulateEnabled?: boolean;
  onSimulateEmergency?: () => void;
}

export function TippyGuardPanel({
  snapshot,
  profile,
  onProfileChange,
  onRefresh,
  onOpenDiagnostics,
  simulateEnabled = false,
  onSimulateEmergency,
}: TippyGuardPanelProps) {
  const effective = snapshot?.effectiveProfile ?? profile;
  const level = snapshot?.pressureLevel ?? "crash_recovery";
  const backendActive = Boolean(snapshot?.backendGuardActive);
  return (
    <article className="panel home-widget tippy-guard-panel" data-testid="tippy-guard-panel">
      <p className="section-label">Tippy Guard</p>
      <h2>Protect your PC while Tippy works</h2>
      <p className="lede">
        Emergency protection is owned by the Tippy Guard backend and cannot be turned off from
        profiles. OBS streaming and recording always take priority.
      </p>
      <p
        className={backendActive ? "notice tippy-guard-source-ok" : "notice tippy-guard-source-warn"}
        data-testid="tippy-guard-source"
        role="status"
      >
        {protectionBanner(snapshot)}
      </p>
      <label className="tippy-guard-profile">
        Performance profile
        <select
          aria-label="Tippy Guard performance profile"
          data-testid="tippy-guard-profile"
          value={profile}
          onChange={(event) => onProfileChange(event.target.value as ResourceProfile)}
        >
          {RESOURCE_PROFILES.map((item) => (
            <option key={item} value={item}>
              {RESOURCE_PROFILE_LABELS[item]}
            </option>
          ))}
        </select>
      </label>
      <dl className="facts tippy-guard-facts">
        <div>
          <dt>Effective now</dt>
          <dd>
            {RESOURCE_PROFILE_LABELS[effective]}
            {profile === "automatic" ? " (Automatic)" : ""}
          </dd>
        </div>
        <div>
          <dt>Pressure</dt>
          <dd data-testid="tippy-guard-pressure">{pressureLabel(level)}</dd>
        </div>
        <div>
          <dt>Emergency protection</dt>
          <dd data-testid="tippy-guard-emergency">
            {backendActive ? "Backend armed" : "Backend not connected"}
          </dd>
        </div>
        <div>
          <dt>OBS priority</dt>
          <dd data-testid="tippy-guard-obs">On</dd>
        </div>
        {backendActive ? (
          <>
            <div>
              <dt>Intensive blocked</dt>
              <dd data-testid="tippy-guard-intensive">
                {snapshot?.intensiveBlocked ? "Yes" : "No"}
              </dd>
            </div>
            <div>
              <dt>Crash recovery</dt>
              <dd data-testid="tippy-guard-crash">
                {snapshot?.crashRecovery ? "Active" : "Clear"}
              </dd>
            </div>
            <div>
              <dt>Restart-loop lock</dt>
              <dd data-testid="tippy-guard-restart-lock">
                {snapshot?.restartLoopBlocked ? "Blocked" : "Off"}
              </dd>
            </div>
            <div>
              <dt>Telemetry</dt>
              <dd data-testid="tippy-guard-telemetry">
                {snapshot?.telemetryHealth === "ok"
                  ? "Verified"
                  : snapshot?.telemetryHealth ?? "Unavailable"}
              </dd>
            </div>
            <div>
              <dt>Worker containment</dt>
              <dd data-testid="tippy-guard-containment">
                {snapshot?.containmentVerified
                  ? snapshot?.containmentStatus ?? "Verified"
                  : snapshot?.containmentStatus ?? "Unverified"}
              </dd>
            </div>
            <div>
              <dt>Containment verified</dt>
              <dd data-testid="tippy-guard-containment-verified">
                {snapshot?.containmentVerified ? "Yes" : "No"}
              </dd>
            </div>
            <div>
              <dt>Commit %</dt>
              <dd data-testid="tippy-guard-commit">
                {(() => {
                  const commit = (snapshot?.readings ?? []).find((r) => r.label === "Commit");
                  return commit?.measured ? commit.value : "Not measured";
                })()}
              </dd>
            </div>
            <div>
              <dt>AI provider</dt>
              <dd data-testid="tippy-guard-provider">
                {snapshot?.activeAiProvider ?? "Not measured"}
              </dd>
            </div>
            <div>
              <dt>Processing stage</dt>
              <dd data-testid="tippy-guard-stage">
                {snapshot?.processingStage ?? "Not measured"}
              </dd>
            </div>
            <div>
              <dt>Analysis windows</dt>
              <dd data-testid="tippy-guard-windows">
                {snapshot?.analysisWindowsCompleted != null &&
                snapshot?.analysisWindowsTotal != null
                  ? `${snapshot.analysisWindowsCompleted}/${snapshot.analysisWindowsTotal}`
                  : "Not measured"}
              </dd>
            </div>
            <div>
              <dt>Last checkpoint</dt>
              <dd data-testid="tippy-guard-checkpoint">
                {snapshot?.lastVerifiedCheckpoint ?? "Not measured"}
              </dd>
            </div>
            <div>
              <dt>Worker memory</dt>
              <dd data-testid="tippy-guard-worker-mem">
                {snapshot?.workerMemoryMb != null
                  ? `${Math.round(snapshot.workerMemoryMb)} MB`
                  : "Not measured"}
              </dd>
            </div>
          </>
        ) : null}
      </dl>
      <div className="tippy-guard-readings" data-testid="tippy-guard-readings">
        {(snapshot?.readings ?? []).map((reading) => (
          <div key={reading.label} className={reading.measured ? "measured" : "unmeasured"}>
            <span>{reading.label}</span>
            <strong>{reading.measured ? reading.value : "Not measured"}</strong>
          </div>
        ))}
      </div>
      <p className="notice" data-testid="tippy-guard-reasons">
        {backendActive
          ? snapshot?.statusMessage
          : "Host readings are informational only. Full Tippy Guard protection requires the desktop Guard backend."}
      </p>
      <div className="tippy-guard-actions">
        <button type="button" className="secondary" data-testid="tippy-guard-refresh" onClick={onRefresh}>
          Refresh readings
        </button>
        {simulateEnabled && onSimulateEmergency ? (
          <button
            type="button"
            className="ghost"
            data-testid="tippy-guard-simulate"
            onClick={onSimulateEmergency}
          >
            Simulate emergency (test only)
          </button>
        ) : null}
        {onOpenDiagnostics ? (
          <button type="button" className="ghost" data-testid="tippy-guard-diagnostics" onClick={onOpenDiagnostics}>
            View System Diagnostics
          </button>
        ) : null}
      </div>
    </article>
  );
}
