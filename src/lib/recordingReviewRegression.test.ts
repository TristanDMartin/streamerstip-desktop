import { describe, expect, it } from "vitest";

import {
  playbackAvailableRequiresDecodedElement,
  resolveHasSourcePlaybackMount,
  shouldUseCompositionClockDuringPlay,
} from "./recordingReviewRegression";

describe("recordingReviewRegression", () => {
  const dataDir = "C:\\Tippy\\Data";
  const origin = "http://127.0.0.1:59102";

  it("mounts source player during external prep with empty preview", () => {
    const mount = resolveHasSourcePlaybackMount({
      hasMedia: true,
      playbackDeferred: false,
      preview: "",
      previewOrigin: origin,
      dataDir,
      previewSourcePath: "E:\\outside\\t3.mp4",
    });
    expect(mount).toBe(true);
  });

  it("does not mount when playback is deferred", () => {
    expect(
      resolveHasSourcePlaybackMount({
        hasMedia: true,
        playbackDeferred: true,
        preview: "",
        previewOrigin: origin,
        dataDir,
        previewSourcePath: "E:\\outside\\t3.mp4",
      }),
    ).toBe(false);
  });

  it("mounts in-dataDir loopback without extra prep", () => {
    expect(
      resolveHasSourcePlaybackMount({
        hasMedia: true,
        playbackDeferred: false,
        preview: `${origin}/v/encoded`,
        previewOrigin: origin,
        dataDir,
        previewSourcePath: `${dataDir}\\playback\\h264-v1.mp4`,
      }),
    ).toBe(true);
  });

  it("does not advance composition clock during V1 source review", () => {
    expect(shouldUseCompositionClockDuringPlay(false)).toBe(false);
    expect(shouldUseCompositionClockDuringPlay(true)).toBe(true);
  });

  it("requires decoded dimensions before playback-available semantics", () => {
    expect(playbackAvailableRequiresDecodedElement(4, 960)).toBe(true);
    expect(playbackAvailableRequiresDecodedElement(0, 0)).toBe(false);
    expect(playbackAvailableRequiresDecodedElement(1, 1920)).toBe(false);
  });
});