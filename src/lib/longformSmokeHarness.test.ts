import { describe, expect, it } from "vitest";
import {
  buildReaction5minSmokePlan,
  buildStreamcopySmokePlan,
  formatSmokeChecklist,
} from "./longformSmokeHarness";
import {
  PREVIEW_WINDOW_MS,
  resolveBoundedPlaybackAction,
  resolveBoundedSeekPlan,
} from "./previewWindow";

describe("longformSmokeHarness", () => {
  it("plans 30s windows covering reaction-5min", () => {
    const plan = buildReaction5minSmokePlan();
    expect(plan.windowMs).toBe(PREVIEW_WINDOW_MS);
    expect(plan.windowStartsMs[0]).toBe(0);
    expect(plan.windowStartsMs[1]).toBe(PREVIEW_WINDOW_MS);
    expect(plan.windowStartsMs.at(-1)).toBe(
      plan.sourceDurationMs - PREVIEW_WINDOW_MS,
    );
    expect(plan.windowStartsMs.length).toBeGreaterThan(3);
    expect(plan.steps).toHaveLength(12);
    expect(formatSmokeChecklist(plan)).toContain("Full duration shown");
  });

  it("offline-verifies play-past-window and cross-window seeks", () => {
    const plan = buildReaction5minSmokePlan();
    expect(
      resolveBoundedPlaybackAction({
        sourceMs: PREVIEW_WINDOW_MS,
        sourceDurationMs: plan.sourceDurationMs,
        windowStartMs: 0,
        elementEnded: true,
      }),
    ).toMatchObject({ kind: "prepare_window", windowStartMs: PREVIEW_WINDOW_MS });
    expect(
      resolveBoundedSeekPlan({
        sourceMs: 180_000,
        sourceDurationMs: plan.sourceDurationMs,
        windowStartMs: 0,
        isPlaying: true,
      }),
    ).toMatchObject({ kind: "prepare_window", windowStartMs: 180_000 });
    expect(
      resolveBoundedSeekPlan({
        sourceMs: 15_000,
        sourceDurationMs: plan.sourceDurationMs,
        windowStartMs: 240_000,
        isPlaying: false,
      }),
    ).toMatchObject({
      kind: "prepare_window",
      windowStartMs: 15_000,
      resumePlaying: false,
    });
  });

  it("stream-copy plan covers the ~150s fixture with 30s windows", () => {
    const plan = buildStreamcopySmokePlan();
    expect(plan.windowStartsMs[0]).toBe(0);
    expect(plan.windowStartsMs.length).toBeGreaterThan(2);
    expect(plan.windowStartsMs.at(-1)).toBe(
      plan.sourceDurationMs - PREVIEW_WINDOW_MS,
    );
  });
});
