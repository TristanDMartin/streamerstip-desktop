import { describe, expect, it } from "vitest";
import {
  buildReaction5minSmokePlan,
  buildStreamcopySmokePlan,
  formatSmokeChecklist,
} from "./longformSmokeHarness";
import { resolveBoundedPlaybackAction, resolveBoundedSeekPlan } from "./previewWindow";

describe("longformSmokeHarness", () => {
  it("plans three 120s windows for reaction-5min", () => {
    const plan = buildReaction5minSmokePlan();
    expect(plan.windowStartsMs).toEqual([0, 120_000, 180_476]);
    expect(plan.steps).toHaveLength(12);
    expect(formatSmokeChecklist(plan)).toContain("Full duration shown");
  });

  it("offline-verifies play-past-120 and cross-window seeks", () => {
    const plan = buildReaction5minSmokePlan();
    expect(
      resolveBoundedPlaybackAction({
        sourceMs: 120_000,
        sourceDurationMs: plan.sourceDurationMs,
        windowStartMs: 0,
        elementEnded: true,
      }),
    ).toMatchObject({ kind: "prepare_window", windowStartMs: 120_000 });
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
        sourceMs: 30_000,
        sourceDurationMs: plan.sourceDurationMs,
        windowStartMs: 240_000,
        isPlaying: false,
      }),
    ).toMatchObject({
      kind: "prepare_window",
      windowStartMs: 30_000,
      resumePlaying: false,
    });
  });

  it("stream-copy plan covers two windows only", () => {
    const plan = buildStreamcopySmokePlan();
    expect(plan.windowStartsMs.length).toBe(2);
    expect(plan.windowStartsMs[0]).toBe(0);
  });
});
