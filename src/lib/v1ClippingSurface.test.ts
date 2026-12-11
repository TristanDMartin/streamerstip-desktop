import { describe, expect, it } from "vitest";
import {
  SHOW_ADVANCED_EDITOR,
  V1_RECORDING_REVIEW,
  V1_STUDIO_TOOLS,
  isV1StudioTool,
  usesRecordingSourcePlayback,
} from "./v1ClippingSurface";

describe("v1ClippingSurface", () => {
  it("hides advanced editor entry points for V1", () => {
    expect(SHOW_ADVANCED_EDITOR).toBe(false);
    expect(V1_RECORDING_REVIEW).toBe(true);
  });

  it("uses full-source playback until a clip is selected", () => {
    expect(usesRecordingSourcePlayback(false)).toBe(true);
    expect(usesRecordingSourcePlayback(true)).toBe(false);
  });

  it("keeps AI, captions, and Director layout presets on V1", () => {
    expect(V1_STUDIO_TOOLS).toEqual(["ai", "captions", "layouts"]);
    expect(isV1StudioTool("ai")).toBe(true);
    expect(isV1StudioTool("captions")).toBe(true);
    expect(isV1StudioTool("layouts")).toBe(true);
  });
});
