import { describe, expect, it } from "vitest";
import {
  buildExportSegmentsFromClips,
  exportUsesOnlySelectedSourceRange,
} from "./clipRenderRange";

describe("clipRenderRange", () => {
  it("maps editor sourceIn/Out into export segments only", () => {
    const audit = buildExportSegmentsFromClips(
      [
        {
          mediaId: "m1",
          sourceInMs: 90_000,
          sourceOutMs: 150_000,
          timelineInMs: 0,
        },
      ],
      300_476,
    );
    expect(audit.ok).toBe(true);
    expect(audit.segments).toEqual([
      { mediaId: "m1", startSec: 90, endSec: 150 },
    ]);
    expect(
      exportUsesOnlySelectedSourceRange(audit, {
        sourceInMs: 90_000,
        sourceOutMs: 150_000,
      }),
    ).toBe(true);
  });

  it("flags a full-file segment as outside a tight selection", () => {
    const audit = buildExportSegmentsFromClips(
      [
        {
          mediaId: "m1",
          sourceInMs: 0,
          sourceOutMs: 300_476,
          timelineInMs: 0,
        },
      ],
      300_476,
    );
    expect(audit.ok).toBe(true);
    expect(
      exportUsesOnlySelectedSourceRange(audit, {
        sourceInMs: 90_000,
        sourceOutMs: 150_000,
      }),
    ).toBe(false);
  });

  it("reports unordered overlapping source as a gap", () => {
    const audit = buildExportSegmentsFromClips(
      [
        {
          mediaId: "m1",
          sourceInMs: 100_000,
          sourceOutMs: 120_000,
          timelineInMs: 0,
        },
        {
          mediaId: "m1",
          sourceInMs: 80_000,
          sourceOutMs: 90_000,
          timelineInMs: 20_000,
        },
      ],
      300_476,
    );
    expect(audit.ok).toBe(false);
    expect(audit.gaps).toContain("overlapping-or-unordered-source");
  });
});
