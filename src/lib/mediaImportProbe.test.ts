import { describe, expect, it } from "vitest";

import {
  IMPORT_PROBE_INCOMPLETE,
  cancelledProbeLooksLikeEmptyTimeline,
  isMediaProbeIncomplete,
} from "./mediaImportProbe";

describe("mediaImportProbe", () => {
  it("flags cancelled probe without metadata as incomplete import", () => {
    const jobs = [
      {
        mediaId: "media_1",
        type: "probe_media",
        state: "cancelled" as const,
        message: "Cancelled — Tippy closed.",
      },
    ];
    expect(isMediaProbeIncomplete(jobs, "media_1", null)).toBe(true);
    expect(IMPORT_PROBE_INCOMPLETE).toContain("Still reading");
  });

  it("does not treat forbidden oversized cancel as recoverable incomplete import", () => {
    const jobs = [
      {
        mediaId: "media_1",
        type: "probe_media",
        state: "cancelled" as const,
        message: "Cancelled — forbidden oversized recording; do not retry.",
      },
    ];
    expect(isMediaProbeIncomplete(jobs, "media_1", null)).toBe(false);
  });

  it("cancelled probe with zero-span clips is not a playable timeline", () => {
    const jobs = [
      {
        mediaId: "media_1",
        type: "probe_media",
        state: "cancelled" as const,
        message: "Cancelled — Tippy closed.",
      },
    ];
    const clips = [
      { track: "v1", sourceInMs: 0, sourceOutMs: 0, timelineInMs: 0 },
    ];
    expect(cancelledProbeLooksLikeEmptyTimeline(jobs, "media_1", null, clips)).toBe(
      true,
    );
  });
});