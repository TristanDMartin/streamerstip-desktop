import { describe, expect, it } from "vitest";

import { FOUNDER_NAV, founderNavById } from "./nav";

describe("founder nav map", () => {
  it("keeps Overview on the home test id", () => {
    const overview = founderNavById("overview");
    expect(overview?.label).toBe("Overview");
    expect(overview?.testId).toBe("home");
    expect(overview?.target).toEqual({ kind: "home" });
  });

  it("routes library smart views without new destinations", () => {
    const favorites = founderNavById("favorites");
    expect(favorites?.target).toEqual({ kind: "library", filter: "favorites" });
    const trash = founderNavById("trash");
    expect(trash?.target).toEqual({ kind: "library", filter: "trash" });
  });

  it("opens AI Highlights as a dedicated destination", () => {
    expect(founderNavById("ai-highlights")?.target).toEqual({ kind: "highlights" });
  });

  it("opens Edit Clip as a dedicated destination", () => {
    expect(founderNavById("video-editor")?.label).toBe("Edit Clip");
    expect(founderNavById("video-editor")?.target).toEqual({ kind: "edit-clip" });
  });

  it("opens StreamReady and Settings destinations", () => {
    expect(founderNavById("capture")?.label).toBe("StreamReady");
    expect(founderNavById("settings")?.target).toEqual({ kind: "settings" });
  });

  it("opens Planner as a connected destination", () => {
    expect(founderNavById("planner")?.target).toEqual({ kind: "planner" });
  });

  it("lists every founder row once", () => {
    const ids = FOUNDER_NAV.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});