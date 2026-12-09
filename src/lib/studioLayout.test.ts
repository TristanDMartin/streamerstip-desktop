import { describe, expect, it } from "vitest";

import {
  applySafeStudioLayout,
  layoutNeedsFacecam,
  nextStudioLayout,
} from "./studioLayout";
import type { AssemblyLayout } from "../types";

const base: AssemblyLayout = {
  layout: "full",
  facecam: "",
  gameplay: "",
  cameraSize: 31,
  cameraX: 92,
  cameraY: 8,
  captionFont: "Arial",
  captionColor: "#ffffff",
  captionPosition: "bottom",
  captionOutline: 3,
  captionShadow: 0,
  audioGain: 100,
  audioMuted: false,
  fadeInMs: 0,
  fadeOutMs: 0,
  audioTrack: 0,
};

describe("studioLayout", () => {
  it("cycles layouts", () => {
    expect(nextStudioLayout("full")).toBe("gameplay");
    expect(nextStudioLayout("blurred")).toBe("full");
  });

  it("falls back safely without facecam evidence", () => {
    const actual = applySafeStudioLayout(base, "gaming", false);
    expect(actual.settings.layout).toBe("blurred");
    expect(actual.note).toMatch(/no facecam evidence/i);
  });

  it("applies facecam layouts when evidence exists", () => {
    expect(layoutNeedsFacecam("balanced")).toBe(true);
    const actual = applySafeStudioLayout(base, "balanced", true);
    expect(actual.settings.layout).toBe("balanced");
    expect(actual.settings.facecam.length).toBeGreaterThan(0);
  });
});
