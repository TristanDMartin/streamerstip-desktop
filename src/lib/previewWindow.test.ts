import { describe, expect, it } from "vitest";
import {
  PREVIEW_WINDOW_MS,
  alignPreviewWindowStart,
  previewTimeSecToSourceMs,
  previewWindowCovers,
  resolveBoundedPlaybackAction,
  sourceMsToPreviewTimeSec,
} from "./previewWindow";

describe("alignPreviewWindowStart", () => {
  it("keeps short media at zero", () => {
    expect(alignPreviewWindowStart(5_000, 60_000)).toBe(0);
  });

  it("clamps near the end of a long recording", () => {
    const duration = 7_609_115;
    const start = alignPreviewWindowStart(7_500_000, duration);
    expect(start).toBe(duration - PREVIEW_WINDOW_MS);
    expect(previewWindowCovers(7_500_000, start)).toBe(true);
  });

  it("starts at the seek target when room remains", () => {
    expect(alignPreviewWindowStart(600_000, 7_609_115)).toBe(600_000);
  });
});

describe("preview window time mapping", () => {
  it("maps source time into the bounded element clock", () => {
    expect(sourceMsToPreviewTimeSec(650_000, 600_000)).toBe(50);
    expect(previewTimeSecToSourceMs(50, 600_000)).toBe(650_000);
  });

  it("reports coverage gaps for scrub outside the window", () => {
    expect(previewWindowCovers(10_000, 0)).toBe(true);
    expect(previewWindowCovers(200_000, 0)).toBe(false);
  });
});

describe("resolveBoundedPlaybackAction", () => {
  const sourceDurationMs = 7_609_115;

  it("plays inside the prepared window on the local element clock", () => {
    expect(
      resolveBoundedPlaybackAction({
        sourceMs: 45_000,
        sourceDurationMs,
        windowStartMs: 0,
      }),
    ).toEqual({ kind: "play_local", previewTimeSec: 45 });
  });

  it("does not treat element end as source end — requests the next window", () => {
    expect(
      resolveBoundedPlaybackAction({
        sourceMs: 120_000,
        sourceDurationMs,
        windowStartMs: 0,
        elementEnded: true,
      }),
    ).toEqual({
      kind: "prepare_window",
      sourceMs: 120_000,
      windowStartMs: 120_000,
    });
  });

  it("maps a mid-file scrub outside the current window to a new prepare", () => {
    expect(
      resolveBoundedPlaybackAction({
        sourceMs: 3_600_000,
        sourceDurationMs,
        windowStartMs: 0,
      }),
    ).toEqual({
      kind: "prepare_window",
      sourceMs: 3_600_000,
      windowStartMs: 3_600_000,
    });
  });

  it("ends only when the source timeline is exhausted", () => {
    expect(
      resolveBoundedPlaybackAction({
        sourceMs: sourceDurationMs,
        sourceDurationMs,
        windowStartMs: sourceDurationMs - PREVIEW_WINDOW_MS,
        elementEnded: true,
      }),
    ).toEqual({ kind: "source_ended" });
  });
});
