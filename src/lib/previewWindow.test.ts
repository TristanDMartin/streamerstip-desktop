import { describe, expect, it, vi } from "vitest";
import {
  PREVIEW_WINDOW_MS,
  adjacentPrefetchSourceMs,
  alignPreviewWindowStart,
  cancelObsoletePreviewSchedule,
  finalPartialWindowStart,
  nextPreviewRequestToken,
  previewTimeSecToSourceMs,
  previewWindowCovers,
  previewWindowCoversRange,
  resolveBoundedPlaybackAction,
  resolveBoundedSeekPlan,
  shouldAcceptPreparedWindow,
  sourceMsToPreviewTimeSec,
} from "./previewWindow";

it("does not skip source time when a bounded packet tail crosses the boundary", () => {
  expect(resolveBoundedPlaybackAction({
    sourceMs: 60_061, sourceDurationMs: 300_476, windowStartMs: 30_000, elementEnded: true,
  })).toEqual({ kind: "prepare_window", sourceMs: 60_000, windowStartMs: 60_000 });
});

describe("alignPreviewWindowStart", () => {
  it("keeps short media at zero", () => {
    expect(alignPreviewWindowStart(5_000, 20_000)).toBe(0);
    expect(alignPreviewWindowStart(5_000, PREVIEW_WINDOW_MS)).toBe(0);
  });

  it("clamps near the end of a long recording", () => {
    const duration = 7_609_115;
    const start = alignPreviewWindowStart(7_600_000, duration);
    expect(start).toBe(duration - PREVIEW_WINDOW_MS);
    expect(previewWindowCovers(7_600_000, start)).toBe(true);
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

  it("requires a preview window to cover the whole clip range", () => {
    expect(previewWindowCoversRange(12_000, 22_000, 12_000)).toBe(true);
    expect(previewWindowCoversRange(35_000, 45_000, 12_000)).toBe(false);
    expect(previewWindowCovers(35_000, 12_000)).toBe(true);
  });
});

describe("resolveBoundedPlaybackAction", () => {
  const sourceDurationMs = 7_609_115;

  it("plays inside the prepared window on the local element clock", () => {
    expect(
      resolveBoundedPlaybackAction({
        sourceMs: 15_000,
        sourceDurationMs,
        windowStartMs: 0,
      }),
    ).toEqual({ kind: "play_local", previewTimeSec: 15 });
  });

  it("seek within window stays local", () => {
    expect(
      resolveBoundedPlaybackAction({
        sourceMs: 20_000,
        sourceDurationMs,
        windowStartMs: 0,
      }).kind,
    ).toBe("play_local");
  });

  it("forward out-of-window seek prepares the covering window", () => {
    expect(
      resolveBoundedPlaybackAction({
        sourceMs: 180_000,
        sourceDurationMs,
        windowStartMs: 0,
      }),
    ).toEqual({
      kind: "prepare_window",
      sourceMs: 180_000,
      windowStartMs: 180_000,
    });
  });

  it("backward out-of-window seek prepares earlier window", () => {
    expect(
      resolveBoundedPlaybackAction({
        sourceMs: 30_000,
        sourceDurationMs,
        windowStartMs: 240_000,
      }),
    ).toEqual({
      kind: "prepare_window",
      sourceMs: 30_000,
      windowStartMs: 30_000,
    });
  });

  it("does not treat element end as source end — requests the next window", () => {
    expect(
      resolveBoundedPlaybackAction({
        sourceMs: PREVIEW_WINDOW_MS,
        sourceDurationMs,
        windowStartMs: 0,
        elementEnded: true,
      }),
    ).toEqual({
      kind: "prepare_window",
      sourceMs: PREVIEW_WINDOW_MS,
      windowStartMs: PREVIEW_WINDOW_MS,
    });
  });

  it("crosses multiple window boundaries from a deep scrub", () => {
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

  it("final partial window aligns near the end", () => {
    const start = finalPartialWindowStart(sourceDurationMs);
    expect(start).toBe(sourceDurationMs - PREVIEW_WINDOW_MS);
    expect(
      resolveBoundedPlaybackAction({
        sourceMs: sourceDurationMs - 5_000,
        sourceDurationMs,
        windowStartMs: start,
      }).kind,
    ).toBe("play_local");
  });
});

describe("resolveBoundedSeekPlan", () => {
  const sourceDurationMs = 600_000;

  it("paused seek outside window keeps resumePlaying false", () => {
    expect(
      resolveBoundedSeekPlan({
        sourceMs: 300_000,
        sourceDurationMs,
        windowStartMs: 0,
        isPlaying: false,
      }),
    ).toEqual({
      kind: "prepare_window",
      sourceMs: 300_000,
      windowStartMs: 300_000,
      resumePlaying: false,
    });
  });

  it("playing seek outside window asks to resume after prep", () => {
    expect(
      resolveBoundedSeekPlan({
        sourceMs: 300_000,
        sourceDurationMs,
        windowStartMs: 0,
        isPlaying: true,
      }).resumePlaying,
    ).toBe(true);
  });

  it("short recordings without gaps stay local (same helper, full coverage)", () => {
    expect(
      resolveBoundedSeekPlan({
        sourceMs: 15_000,
        sourceDurationMs: 120_000,
        windowStartMs: 0,
        windowMs: 120_000,
        isPlaying: true,
      }),
    ).toEqual({
      kind: "play_local",
      sourceMs: 15_000,
      previewTimeSec: 15,
      resumePlaying: true,
    });
  });
});

describe("preview request generation and stale rejection", () => {
  it("rapid scrubbing bumps generation and keeps the latest target", () => {
    const first = nextPreviewRequestToken(0, 120_000, 7_609_115);
    const second = nextPreviewRequestToken(first.generation, 480_000, 7_609_115);
    expect(second.generation).toBe(first.generation + 1);
    expect(second.expectedWindowStartMs).toBe(480_000);
    expect(
      shouldAcceptPreparedWindow({
        active: second,
        arrivedWindowStartMs: first.expectedWindowStartMs,
        arrivedGeneration: first.generation,
      }),
    ).toBe(false);
    expect(
      shouldAcceptPreparedWindow({
        active: second,
        arrivedWindowStartMs: second.expectedWindowStartMs,
        arrivedGeneration: second.generation,
      }),
    ).toBe(true);
  });

  it("cancels an obsolete debounce timer", () => {
    const clearTimer = vi.fn();
    expect(
      cancelObsoletePreviewSchedule({ timerId: 42, clearTimer }),
    ).toBeNull();
    expect(clearTimer).toHaveBeenCalledWith(42);
    expect(
      cancelObsoletePreviewSchedule({ timerId: null, clearTimer }),
    ).toBeNull();
  });

  it("Guard refusal leaves preparation blocked (no accept without active match)", () => {
    // When Guard refuses, no window arrives; callers keep active token and show error.
    const active = nextPreviewRequestToken(0, 240_000, 7_609_115);
    expect(
      shouldAcceptPreparedWindow({
        active,
        arrivedWindowStartMs: 0,
      }),
    ).toBe(false);
  });
});

describe("adjacent prefetch", () => {
  it("returns neighbors only when Guard allows prefetch", () => {
    expect(
      adjacentPrefetchSourceMs({
        windowStartMs: 120_000,
        sourceDurationMs: 600_000,
        guardAllowsPrefetch: false,
      }),
    ).toEqual([]);
    expect(
      adjacentPrefetchSourceMs({
        windowStartMs: 120_000,
        sourceDurationMs: 600_000,
        guardAllowsPrefetch: true,
      }),
    ).toEqual([150_000, 90_000]);
  });
});

describe("project reopen timestamp persistence", () => {
  it("maps a persisted source timestamp back into a window-local clock", () => {
    const persistedSourceMs = 245_500;
    const windowStart = alignPreviewWindowStart(persistedSourceMs, 7_609_115);
    expect(windowStart).toBe(245_500);
    expect(sourceMsToPreviewTimeSec(persistedSourceMs, windowStart)).toBe(0);
    expect(
      resolveBoundedPlaybackAction({
        sourceMs: persistedSourceMs,
        sourceDurationMs: 7_609_115,
        windowStartMs: windowStart,
      }),
    ).toEqual({ kind: "play_local", previewTimeSec: 0 });
  });
});
