import { describe, expect, it } from "vitest";

import { FOUNDER_NAV, SHELL_NAV, SHELL_SETTINGS_NAV, founderNavById } from "./nav";

describe("founder nav map", () => {
  it("keeps Home on the home test id", () => {
    const home = founderNavById("overview");
    expect(home?.label).toBe("Home");
    expect(home?.testId).toBe("home");
    expect(home?.target).toEqual({ kind: "home" });
  });

  it("uses the Phase 3.1 sidebar destinations", () => {
    expect(SHELL_NAV.map((item) => item.label)).toEqual([
      "Home",
      "Projects",
      "Highlights",
      "StreamReady",
      "Media Library",
    ]);
    expect(SHELL_SETTINGS_NAV.label).toBe("Settings");
    expect([...SHELL_NAV.map((item) => item.label), SHELL_SETTINGS_NAV.label]).toEqual([
      "Home",
      "Projects",
      "Highlights",
      "StreamReady",
      "Media Library",
      "Settings",
    ]);
    expect(SHELL_NAV.map((item) => item.label)).not.toContain("Ask Tippy");
    expect(SHELL_NAV.map((item) => item.label)).not.toContain("Planner");
    expect(SHELL_NAV.map((item) => item.label)).not.toContain("Approvals");
    expect(SHELL_NAV.map((item) => item.label)).not.toContain("Recordings");
    expect(SHELL_NAV.map((item) => item.label)).not.toContain("Twitch Clips");
    expect(SHELL_NAV.map((item) => item.label)).not.toContain("Live Clips");
    expect(SHELL_NAV.map((item) => item.label)).not.toContain("AI Highlights");
  });

  it("keeps Edit Clip off the primary shell rail", () => {
    expect(SHELL_NAV.some((item) => item.target.kind === "edit-clip")).toBe(false);
    expect(founderNavById("video-editor")?.target).toEqual({ kind: "edit-clip" });
  });

  it("does not promote contextual edit tools as shell pages", () => {
    const labels = SHELL_NAV.map((item) => item.label);
    for (const blocked of ["Studio", "Templates", "Brand Kit", "AI Tools", "Integrations", "Captions", "Layouts", "Elements", "Effects"]) {
      expect(labels).not.toContain(blocked);
    }
  });

  it("lists every founder row once", () => {
    const ids = FOUNDER_NAV.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
