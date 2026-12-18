import { describe, expect, it } from "vitest";

import {
  applySafeStudioLayout,
  captionFromMoment,
  DIRECTOR_PRESETS,
  horizontalKeepsSource,
  layoutNeedsFacecam,
  nextStudioLayout,
  verticalObjectPosition,
} from "./studioLayout";
import type { AssemblyLayout } from "../types";
import { WEBCAM_MISSING_PROMPT } from "./webcamGeometry";

const base: AssemblyLayout = {
  layout: "full",
  facecam: "",
  gameplay: "",
  cameraSize: 35,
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
  cameraShape: "circular",
};

describe("studioLayout", () => {
  it("cycles the four Generate layouts", () => {
    expect(nextStudioLayout("full")).toBe("floating");
    expect(nextStudioLayout("gameplay")).toBe("full");
  });

  it("prompts Gameplay Only or manual crop without inventing a webcam box", () => {
    const actual = applySafeStudioLayout(base, "floating", false);
    expect(actual.settings.layout).toBe("floating");
    expect(actual.settings.facecam).toBe("");
    expect(actual.canGenerate).toBe(false);
    expect(actual.note).toBe(WEBCAM_MISSING_PROMPT);
  });

  it("applies facecam layouts when stored crop exists", () => {
    expect(layoutNeedsFacecam("balanced")).toBe(true);
    const actual = applySafeStudioLayout(
      { ...base, facecam: "75,0,25,25" },
      "balanced",
      true,
    );
    expect(actual.settings.layout).toBe("balanced");
    expect(actual.settings.facecam).toBe("75,0,25,25");
    expect(actual.canGenerate).toBe(true);
    expect(actual.tone).toBe("info");
  });

  it("keeps recording webcam geometry when switching Gameplay Only then Floating", () => {
    const floating = applySafeStudioLayout(
      { ...base, layout: "floating", facecam: "82.5,3.3333,15,20" },
      "floating",
      true,
    );
    const gameplay = applySafeStudioLayout(floating.settings, "gameplay", true);
    expect(gameplay.settings.layout).toBe("gameplay");
    expect(gameplay.settings.facecam).toBe("82.5,3.3333,15,20");
    expect(gameplay.tone).toBe("info");
    const back = applySafeStudioLayout(gameplay.settings, "floating", true);
    expect(back.settings.layout).toBe("floating");
    expect(back.settings.facecam).toBe("82.5,3.3333,15,20");
    expect(back.canGenerate).toBe(true);
    expect(back.tone).toBe("info");
    expect(back.note).not.toBe(WEBCAM_MISSING_PROMPT);
  });

  it("restores recording-level crop when composition facecam was cleared", () => {
    const actual = applySafeStudioLayout(
      { ...base, layout: "gameplay", facecam: "" },
      "floating",
      true,
      "82.5,3.3333,15,20",
    );
    expect(actual.settings.facecam).toBe("82.5,3.3333,15,20");
    expect(actual.tone).toBe("info");
  });

  it("fills gameplay in the vertical pane instead of panning to the webcam", () => {
    expect(verticalObjectPosition({ ...base, layout: "floating", cameraX: 92, cameraY: 8 })).toBe(
      "50% 50%",
    );
  });

  it("exposes named Director presets without inventing encode", () => {
    expect(DIRECTOR_PRESETS.map((preset) => preset.label)).toEqual([
      "Floating Webcam",
      "Balanced Split",
      "Gameplay Only",
      "Horizontal Full",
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
