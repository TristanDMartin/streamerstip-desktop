import { describe, expect, it } from "vitest";

import { FOUNDER_NAV, SHELL_NAV, founderNavById } from "./nav";

describe("founder nav map", () => {
  it("keeps Home on the home test id", () => {
    const home = founderNavById("overview");
    expect(home?.label).toBe("Home");
    expect(home?.testId).toBe("home");
    expect(home?.target).toEqual({ kind: "home" });
  });

  it("uses Tippy Studio shell destinations", () => {
    expect(SHELL_NAV.map((item) => item.id)).toEqual([
      "studio",
      "overview",
      "projects",
      "library",
      "templates",
      "ai-tools",
      "brand",
      "integrations",
      "tippy-ai",
      "settings",
    ]);
  });

  it("opens Studio as Edit Clip", () => {
    expect(founderNavById("studio")?.target).toEqual({ kind: "edit-clip" });
  });

  it("opens Media Library and AI Tools destinations", () => {
    expect(founderNavById("library")?.label).toBe("Media Library");
    expect(founderNavById("ai-tools")?.target).toEqual({ kind: "highlights" });
  });

  it("lists every founder row once", () => {
    const ids = FOUNDER_NAV.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
