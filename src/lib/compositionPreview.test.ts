import { describe, expect, it } from "vitest";

import {
  COMPOSITION_PREVIEW_UNAVAILABLE,
  clipRelativePlayhead,
  compositionPaneMountsPlayer,
  compositionPreviewGeometry,
  compositionPreviewShowsPlayer,
  resolveCompositionPreviewMount,
} from "./compositionPreview";
import { resolveHasSourcePlaybackMount } from "./recordingReviewRegression";
import {
  buildExportCompositionSpec,
  defaultAssemblyLayout,
} from "./exportCompositionSpec";

describe("compositionPreview", () => {
  const clip = { timelineInMs: 0, sourceInMs: 41500, sourceOutMs: 51500 };

  it("maps source-time playhead into the selected clip timeline", () => {
    expect(clipRelativePlayhead(41500, clip)).toBe(0);
    expect(clipRelativePlayhead(46500, clip)).toBe(5000);
    expect(clipRelativePlayhead(2500, clip)).toBe(2500);
    expect(clipRelativePlayhead(90000, clip)).toBe(0);
  });

  it("keeps the recovered player instead of a black pane when /v/ can mount", () => {
    const mount = resolveCompositionPreviewMount({
      clipReviewActive: true,
      hasSourcePlaybackMount: true,
      previewFailed: false,
      hasPlayableClip: true,
      playheadMs: 41500,
      selectedClip: clip,
    });
    expect(mount).toEqual({ kind: "player", playheadMs: 0 });
    expect(compositionPreviewShowsPlayer(mount, "video")).toBe(true);
  });

  it("mounts vertical composition from recovered loopback when preview URL is empty", () => {
    const hasSourcePlaybackMount = resolveHasSourcePlaybackMount({
      hasMedia: true,
      playbackDeferred: false,
      preview: "",
      previewOrigin: "http://127.0.0.1:57058",
      dataDir: "C:\\Tippy\\Data",
      previewSourcePath: "E:\\Tippy-Test-Media\\t3-fixtures\\t3-2min-gen-reaction-180-300.mp4",
    });
    expect(hasSourcePlaybackMount).toBe(true);
    expect(
      compositionPaneMountsPlayer({
        clipReviewActive: true,
        hasSourcePlaybackMount,
        trackVisible: true,
      }),
    ).toBe(true);
  });

  it("does not idle the vertical pane when recovered sourcePath can still mount", () => {
    expect(
      compositionPaneMountsPlayer({
        clipReviewActive: true,
        hasSourcePlaybackMount: true,
        trackVisible: true,
      }),
    ).toBe(true);
    expect(
      compositionPaneMountsPlayer({
        clipReviewActive: true,
        hasSourcePlaybackMount: false,
        trackVisible: true,
      }),
    ).toBe(false);
  });

  it("shows an actionable error when composition preview cannot mount", () => {
    const mount = resolveCompositionPreviewMount({
      clipReviewActive: true,
      hasSourcePlaybackMount: false,
      previewFailed: false,
      hasPlayableClip: true,
      playheadMs: 0,
      selectedClip: clip,
    });
    expect(mount).toEqual({
      kind: "error",
      message: COMPOSITION_PREVIEW_UNAVAILABLE,
    });
    expect(compositionPreviewShowsPlayer(mount, "video")).toBe(false);
  });

  it("matches export spec geometry for Floating Webcam", () => {
    const spec = buildExportCompositionSpec(
      defaultAssemblyLayout({
        layout: "floating",
        facecam: "82.5,3.3333,15,20",
        cameraSize: 35,
        cameraX: 92,
        cameraY: 8,
        cameraShape: "circular",
      }),
    );
    expect(spec.maskShape).toBe("circular");
    expect(spec.webcam?.maskShape).toBe("circular");
    const geometry = compositionPreviewGeometry(spec);
    expect(geometry.layout).toBe(spec.layout);
    expect(geometry.gameplayFit).toBe("cover");
    expect(geometry.gameplayPosition).toBe("50% 50%");
    expect(geometry.webcamPip?.borderRadius).toBe("50%");
    expect(geometry.webcamPip?.width).toBe("35%");
    expect(geometry.balancedSplit).toBeNull();
  });

  it("uses Balanced Split panel shares from the export spec", () => {
    const spec = buildExportCompositionSpec(
      defaultAssemblyLayout({
        layout: "balanced",
        facecam: "75,0,25,25",
      }),
    );
    const geometry = compositionPreviewGeometry(spec);
    expect(geometry.balancedSplit).toEqual({
      webcamShare: 0.35,
      gameplayShare: 0.65,
    });
    expect(geometry.webcamPip).toBeNull();
  });
});
