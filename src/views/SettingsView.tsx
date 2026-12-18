import { TippyGuardPanel } from "../components/TippyGuardPanel";
import { BUILD_INFO } from "../lib/buildInfo";
import type { TippyGuardSnapshot, ResourceProfile } from "../lib/tippyGuard";
import { normalizeLegacyDeviceLabel } from "../lib/localDeviceLabel";
import type { AppMeta } from "../types";

function formatBuildDate(value: string): string {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return value;
  return new Date(parsed).toLocaleString("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

interface SettingsViewProps {
  meta: AppMeta | null;
  theme: "light" | "dark";
  onThemeChange: (theme: "light" | "dark") => void;
  onReplayOnboarding: () => void;
  guardSnapshot: TippyGuardSnapshot | null;
  guardProfile: ResourceProfile;
  onGuardProfileChange: (profile: ResourceProfile) => void;
  onGuardRefresh: () => void;
  onSimulateEmergency?: () => void;
}

export function SettingsView({
  meta,
  theme,
  onThemeChange,
  onReplayOnboarding,
  guardSnapshot,
  guardProfile,
  onGuardProfileChange,
  onGuardRefresh,
  onSimulateEmergency,
}: SettingsViewProps) {
  return (
    <section className="workspace settings-view" data-testid="settings-view">
      <header className="panel settings-hero">
        <p className="eyebrow">Studio</p>
        <h1>Settings</h1>
        <p className="lede">
          Appearance, recovery, and technical diagnostics stay on this page.
          Tippy Guard details live here.
        </p>
      </header>
      <div className="settings-grid">
        <p className="section-label" data-testid="settings-diagnostics">
          Technical diagnostics
        </p>
        <TippyGuardPanel
          snapshot={guardSnapshot}
          profile={guardProfile}
          onProfileChange={onGuardProfileChange}
          onRefresh={() => void onGuardRefresh()}
          simulateEnabled={Boolean(meta?.guardSimulateEnabled)}
          onSimulateEmergency={onSimulateEmergency}
        />
        <article className="panel home-widget">
          <p className="section-label">Appearance</p>
          <div className="settings-row">
            <span>Theme</span>
            <div className="settings-toggle">
              <button
                type="button"
                className={theme === "dark" ? "ghost on" : "ghost"}
                aria-pressed={theme === "dark"}
                onClick={() => onThemeChange("dark")}
              >
                Dark
              </button>
              <button
                type="button"
                className={theme === "light" ? "ghost on" : "ghost"}
                aria-pressed={theme === "light"}
                onClick={() => onThemeChange("light")}
              >
                Light
              </button>
            </div>
          </div>
          <button type="button" className="ghost" onClick={onReplayOnboarding}>
            Replay first-run tour
          </button>
        </article>
        <article className="panel home-widget" data-testid="about-tippy-studio">
          <p className="section-label">About Tippy Studio</p>
          <dl className="facts">
            <div>
              <dt>App version</dt>
              <dd>{BUILD_INFO.version}</dd>
            </div>
            <div>
              <dt>Build date</dt>
              <dd>{formatBuildDate(BUILD_INFO.builtAt)}</dd>
            </div>
            <div>
              <dt>Build</dt>
              <dd className="mono">{BUILD_INFO.commit}</dd>
            </div>
            <div data-testid="about-data-dir">
              <dt>Data folder</dt>
              <dd className="mono">{meta?.dataDir ?? "Unresolved"}</dd>
            </div>
            <div data-testid="about-engine-root">
              <dt>Engine root</dt>
              <dd className="mono">
                {meta?.streamerstipReactRoot ??
                  meta?.engineIdentity?.loadedRoot ??
                  "Unresolved"}
              </dd>
            </div>
            <div data-testid="about-engine-sha">
              <dt>Engine pin</dt>
              <dd className="mono">
                {meta?.engineIdentity
                  ? `${meta.engineIdentity.matches ? "match" : "mismatch"} · ${meta.engineIdentity.actualSha?.slice(0, 8) ?? "none"}`
                  : "Unresolved"}
              </dd>
            </div>
          </dl>
          <p className="lede">
            Confirm build commit, data folder, and engine pin match the expected
            founder acceptance identity before long recordings.
          </p>
        </article>
        <article className="panel home-widget">
          <p className="section-label">Local profile</p>
          <dl className="facts">
            <div>
              <dt>Account</dt>
              <dd>
                {normalizeLegacyDeviceLabel(
                  meta?.account.label ?? "",
                  meta?.hostPlatform,
                )}
              </dd>
            </div>
            <div>
              <dt>Media engine</dt>
              <dd>{meta?.engine.ready ? "Ready" : "Unavailable"}</dd>
            </div>
            <div data-testid="engine-identity">
              <dt>Director engine</dt>
              <dd className="mono">
                {meta?.engineIdentity
                  ? `${meta.engineIdentity.matches ? "pin match" : "SHA mismatch"} · expected ${meta.engineIdentity.expectedSha.slice(0, 8)} · actual ${meta.engineIdentity.actualSha?.slice(0, 8) ?? "none"} · ${meta.engineIdentity.source}`
                  : "Unresolved"}
              </dd>
            </div>
          </dl>
          <p className="lede">
            After an unexpected stop, Tippy opens in recovery mode and does not
            auto-resume intensive jobs. Resume from the project when Processing
            can run. Tippy Guard emergency protection does not depend on this screen.
          </p>
        </article>
        {meta?.flags.desktopOperatorMode ? (
          <article className="panel home-widget" data-testid="operator-flags">
            <p className="section-label">Operator</p>
            <dl className="facts">
              <div>
                <dt>Data folder</dt>
                <dd className="mono">{meta.dataDir}</dd>
              </div>
            </dl>
            <ul className="settings-flags">
              <li>VOD intelligence · {meta.flags.desktopVodIntelligence ? "On" : "Off"}</li>
              <li>Chat replay · {meta.flags.desktopChatReplay ? "On" : "Off"}</li>
              <li>Auto reframe · {meta.flags.desktopAutoReframe ? "On" : "Off"}</li>
            </ul>
          </article>
        ) : null}
      </div>
    </section>
  );
}
