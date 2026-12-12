import "@fontsource/nunito/400.css";
import "@fontsource/nunito/600.css";
import "@fontsource/nunito/700.css";
import React from "react";
import ReactDOM from "react-dom/client";

import { App } from "./App";
import {
  StudioBootFailureView,
  StudioStartupErrorBoundary,
} from "./components/StudioStartupRecovery";
import "./styles.css";

function BootRoot(): React.ReactElement {
  return (
    <StudioStartupErrorBoundary scope="app">
      <App />
    </StudioStartupErrorBoundary>
  );
}

const mountNode = document.getElementById("root");
if (!mountNode) {
  throw new Error("Missing #root mount node");
}

try {
  ReactDOM.createRoot(mountNode).render(
    <React.StrictMode>
      <BootRoot />
    </React.StrictMode>,
  );
} catch (err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  const detail = err instanceof Error ? err.stack : undefined;
  ReactDOM.createRoot(mountNode).render(
    <StudioBootFailureView message={message} detail={detail} />,
  );
}