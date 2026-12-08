import { describe, expect, it } from "vitest";

import {
  collectSnapPoints,
  isPlaceholderCaption,
  normalizeStudioAspect,
  resolvePrimaryVideoClips,
  snapTimelineMs,
} from "./studioControls";

describe("studioControls", () => {
  it("normalizes aspect presets", () => {
    expect(normalizeStudioAspect("9:16")).toBe("9:16");
    expect(normalizeStudioAspect("")).toBe("16:9");
    expect(normalizeStudioAspect("nope")).toBe("16:9");
  });

  it("snaps to nearby timeline magnets", () => {
    expect(snapTimelineMs(98, [0, 100, 400], 10)).toBe(100);
    expect(snapTimelineMs(50, [0, 100, 400], 10)).toBe(50);
  });

  it("collects clip edge snap points", () => {
    expect(
      collectSnapPoints(
        [{ timelineInMs: 0, sourceInMs: 0, sourceOutMs: 1000 }],
        1000,
      ),
    ).toEqual([0, 1000]);
  });

  it("detects placeholder captions", () => {
    expect(isPlaceholderCaption("Caption")).toBe(true);
    expect(isPlaceholderCaption("  ")).toBe(true);
    expect(isPlaceholderCaption("Real line")).toBe(false);
  });

  it("lists composition video clips in timeline order (not V1-prefer)", () => {
    const clips = [
      { track: "v2", sourceInMs: 100, sourceOutMs: 500, timelineInMs: 100 },
      { track: "a1", sourceInMs: 0, sourceOutMs: 500, timelineInMs: 0 },
      { track: "v1", sourceInMs: 0, sourceOutMs: 400, timelineInMs: 0 },
    ];
    expect(resolvePrimaryVideoClips(clips).map((c) => c.track)).toEqual(["v1", "v2"]);
    expect(
      resolvePrimaryVideoClips(clips.filter((c) => c.track !== "v1")).map((c) => c.track),
    ).toEqual(["v2"]);
    expect(resolvePrimaryVideoClips(clips.filter((c) => c.track === "a1"))).toEqual([]);
  });
});
