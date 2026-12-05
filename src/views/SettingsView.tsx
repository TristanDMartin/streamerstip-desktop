import type { AppMeta } from "../types";

interface SettingsViewProps {
  meta: AppMeta | null;
  theme: "light" | "dark";
  onThemeChange: (theme: "light" | "dark") => void;
  onReplayOnboarding: () => void;
}

export function SettingsView({
  meta,
  theme,
  onThemeChange,
  onReplayOnboarding,
}: SettingsViewProps) {
  return (
    <section className="workspace settings-view" data-testid="settings-view">
      <header className="panel settings-hero">
        <p className="eyebrow">Studio</p>
        <h1>Settings</h1>
        <p className="lede">
          Comfort glass prefs stay local. Intelligence, playback, and media
          contracts are unchanged.
        </p>
      </header>
      <div className="settings-grid">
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
        <article className="panel home-widget">
          <p className="section-label">Local profile</p>
          <dl className="facts">
            <div>
              <dt>Account</dt>
              <dd>{meta?.account.label ?? "Waiting for identity"}</dd>
            </div>
            <div>
              <dt>Data folder</dt>
              <dd className="mono">{meta?.dataDir ?? "—"}</dd>
            </div>
            <div>
              <dt>Engine</dt>
              <dd>{meta?.engine.ready ? "Ready" : meta?.engine.message ?? "Checking…"}</dd>
            </div>
          </dl>
        </article>
        <article className="panel home-widget">
          <p className="section-label">Feature flags</p>
          <ul className="settings-flags">
            <li>VOD intelligence · {meta?.flags.desktopVodIntelligence ? "On" : "Off"}</li>
            <li>Chat replay · {meta?.flags.desktopChatReplay ? "On" : "Off"}</li>
            <li>Auto reframe · {meta?.flags.desktopAutoReframe ? "On" : "Off"}</li>
          </ul>
        </article>
      </div>
    </section>
  );
}
