import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { StudioStartupErrorBoundary } from "./StudioStartupRecovery";

function BrokenChild(): null {
  throw new Error("simulated editor crash");
}

describe("StudioStartupErrorBoundary", () => {
  it("renders recoverable UI instead of blank when a child throws", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(
      <StudioStartupErrorBoundary scope="editor">
        <BrokenChild />
      </StudioStartupErrorBoundary>,
    );
    expect(screen.getByTestId("studio-startup-recovery")).toBeTruthy();
    expect(screen.getByTestId("studio-startup-recovery-message").textContent).toContain(
      "simulated editor crash",
    );
    consoleError.mockRestore();
  });
});