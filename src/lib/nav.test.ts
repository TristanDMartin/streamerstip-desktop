import { describe, expect, it } from "vitest";

import { FOUNDER_NAV, SHELL_NAV, SHELL_SETTINGS_NAV, founderNavById } from "./nav";

describe("founder nav map", () => {
  it("keeps Home on the home test id", () => {
    const home = founderNavById("overview");
    expect(home?.label).toBe("Home");
    expect(home?.testId).toBe("home");
    expect(home?.target).toEqual({ kind: "home" });
  });

  it("uses the V1 clipping-first sidebar destinations", () => {
    expect(SHELL_NAV.map((item) => item.label)).toEqual([
      "Home",
      "Recordings",
      "AI Highlights",
      "Twitch Clips",
      "Live Clips",
      "Media Library",
      "StreamReady",
    ]);
    expect(SHELL_SETTINGS_NAV.label).toBe("Settings");
    expect(SHELL_NAV.map((item) => item.label)).not.toContain("Projects");
    expect(SHELL_NAV.map((item) => item.label)).not.toContain("Planner");
    expect(SHELL_NAV.map((item) => item.label)).not.toContain("Ask Tippy");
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
