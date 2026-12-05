import {
  pressureLabel,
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
}

export function TippyGuardPanel({
  snapshot,
  profile,
  onProfileChange,
  onRefresh,
  onOpenDiagnostics,
}: TippyGuardPanelProps) {
  const effective = snapshot?.effectiveProfile ?? profile;
  const level = snapshot?.pressureLevel ?? "crash_recovery";
  return (
    <article className="panel home-widget tippy-guard-panel" data-testid="tippy-guard-panel">
      <p className="section-label">Tippy Guard</p>
      <h2>Protect your PC while Tippy works</h2>
      <p className="lede">
        Emergency protection stays on for every profile. OBS streaming and recording always take
        priority over Tippy processing.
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
          <dd data-testid="tippy-guard-emergency">Always enabled</dd>
        </div>
        <div>
          <dt>OBS priority</dt>
          <dd data-testid="tippy-guard-obs">On</dd>
        </div>
      </dl>
      <div className="tippy-guard-readings" data-testid="tippy-guard-readings">
        {(snapshot?.readings ?? []).map((reading) => (
          <div key={reading.label} className={reading.measured ? "measured" : "unmeasured"}>
            <span>{reading.label}</span>
            <strong>{reading.measured ? reading.value : "Not measured"}</strong>
          </div>
        ))}
      </div>
      {snapshot?.reasons.length ? (
        <p className="notice" data-testid="tippy-guard-reasons">
          {snapshot.suspendProcessing
            ? `Processing suspended: ${snapshot.reasons.join(", ")}`
            : `Watching: ${snapshot.reasons.join(", ")}`}
        </p>
      ) : (
        <p className="notice">
          {snapshot?.suspendProcessing
            ? "Processing is paused until Tippy Guard confirms headroom."
            : "Processing can run under the current Tippy Guard profile."}
        </p>
      )}
      <div className="tippy-guard-actions">
        <button type="button" className="secondary" data-testid="tippy-guard-refresh" onClick={onRefresh}>
          Refresh readings
        </button>
        {onOpenDiagnostics ? (
          <button type="button" className="ghost" data-testid="tippy-guard-diagnostics" onClick={onOpenDiagnostics}>
            View System Diagnostics
          </button>
        ) : null}
      </div>
    </article>
  );
}
