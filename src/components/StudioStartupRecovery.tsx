import { Component, type ErrorInfo, type ReactNode } from "react";

export type StudioRecoveryScope = "app" | "editor";

interface StudioStartupErrorBoundaryProps {
  children: ReactNode;
  scope: StudioRecoveryScope;
}

interface StudioStartupErrorBoundaryState {
  error: Error | null;
}

function recoveryTitle(scope: StudioRecoveryScope): string {
  return scope === "app"
    ? "Tippy Studio could not start"
    : "Recording editor could not load";
}

function recoveryDetail(scope: StudioRecoveryScope): string {
  return scope === "app"
    ? "The interface stopped before it finished loading. Rust services may still be running (preview server, projects)."
    : "Opening this recording crashed the editor view. Your project data on disk is unchanged.";
}

export class StudioStartupErrorBoundary extends Component<
  StudioStartupErrorBoundaryProps,
  StudioStartupErrorBoundaryState
> {
  state: StudioStartupErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): StudioStartupErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    const tag = `[tippy-ui:${this.props.scope}]`;
    console.error(tag, error.message, info.componentStack ?? "");
  }

  private handleRetry = (): void => {
    this.setState({ error: null });
    window.location.reload();
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) {
      return this.props.children;
    }
    const scope = this.props.scope;
    return (
      <section
        className="workspace startup-recovery"
        data-testid="studio-startup-recovery"
        data-recovery-scope={scope}
      >
        <div className="panel editor fidelity-board">
          <h2>{recoveryTitle(scope)}</h2>
          <p className="lede">{recoveryDetail(scope)}</p>
          <p className="banner" data-testid="studio-startup-recovery-message">
            {error.message || "Unknown error"}
          </p>
          <div className="new-project-actions">
            <button type="button" className="primary" onClick={this.handleRetry}>
              Reload Studio
            </button>
            <button
              type="button"
              className="ghost"
              onClick={() => {
                void navigator.clipboard?.writeText(
                  `${error.name}: ${error.message}\n${error.stack ?? ""}`,
                );
              }}
            >
              Copy error details
            </button>
          </div>
          <p className="notice">
            On macOS, Safari Develop → this Mac → Tippy Studio → index.html shows
            WebKit console errors when inspector is available.
          </p>
        </div>
      </section>
    );
  }
}

function BootFailurePanel({
  message,
  detail,
}: {
  message: string;
  detail?: string;
}): ReactNode {
  return (
    <section className="workspace startup-recovery" data-testid="studio-boot-failure">
      <div className="panel editor fidelity-board">
        <h2>Tippy Studio could not start</h2>
        <p className="lede">
          JavaScript failed before the app mounted (bundle load or uncaught startup
          error).
        </p>
        <p className="banner" data-testid="studio-boot-failure-message">
          {message}
        </p>
        {detail ? (
          <pre className="notice" style={{ whiteSpace: "pre-wrap", fontSize: "12px" }}>
            {detail}
          </pre>
        ) : null}
        <div className="new-project-actions">
          <button type="button" className="primary" onClick={() => window.location.reload()}>
            Reload Studio
          </button>
        </div>
      </div>
    </section>
  );
}

export function StudioBootFailureView({
  message,
  detail,
}: {
  message: string;
  detail?: string;
}): ReactNode {
  return <BootFailurePanel message={message} detail={detail} />;
}