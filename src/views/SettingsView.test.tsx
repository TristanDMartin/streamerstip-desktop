import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SettingsView } from "./SettingsView";

describe("SettingsView", () => {
  afterEach(() => {
    cleanup();
  });

  it("keeps technical diagnostics and appearance on Settings", () => {
    render(
      <SettingsView
        meta={null}
        theme="dark"
        onThemeChange={vi.fn()}
        onReplayOnboarding={vi.fn()}
        guardSnapshot={null}
        guardProfile="automatic"
        onGuardProfileChange={vi.fn()}
        onGuardRefresh={vi.fn()}
      />,
    );
    expect(screen.getByTestId("settings-view")).toBeTruthy();
    expect(screen.getByTestId("settings-diagnostics")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Light" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Dark" })).toBeTruthy();
  });
});
