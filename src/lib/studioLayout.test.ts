import { describe, expect, it } from "vitest";

import {
  applySafeStudioLayout,
  captionFromMoment,
  DIRECTOR_PRESETS,
  horizontalKeepsSource,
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
  placementMode: "automatic",
  webcamPlacement: "automatic",
  cameraShape: "rectangular",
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

  it("exposes named Director presets without inventing encode", () => {
    expect(DIRECTOR_PRESETS.map((preset) => preset.label)).toEqual([
      "Balanced Split",
      "Gameplay Focus",
      "Reaction Focus",
      "Gameplay Only",
      "Safe Fit",
    ]);
    expect(horizontalKeepsSource()).toBe(true);
  });

  it("maps moment quote into caption timing for selected moment", () => {
    const actual = captionFromMoment({
      quote: "Why would you uncover me this?",
      startMs: 6500,
      endMs: 16500,
    });
    expect(actual.text).toBe("Why would you uncover me this?");
    expect(actual.startMs).toBe(6500);
    expect(actual.endMs).toBe(16500);
  });
});
