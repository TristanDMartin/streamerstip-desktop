import { describe, expect, it } from "vitest";
import { resolveTrimAtPlayhead } from "./trimAtPlayhead";

describe("resolveTrimAtPlayhead", () => {
  const clip = {
    timelineInMs: 1000,
    sourceInMs: 5000,
    sourceOutMs: 15000,
  };

  it("sets in when playhead is in the first half", () => {
    const actual = resolveTrimAtPlayhead({ ...clip, playheadMs: 2000 });
    expect(actual).toEqual({ ok: true, startMs: 6000, endMs: 15000 });
  });

  it("sets out when playhead is in the second half", () => {
    const actual = resolveTrimAtPlayhead({ ...clip, playheadMs: 8000 });
    expect(actual).toEqual({ ok: true, startMs: 5000, endMs: 12000 });
  });

  it("rejects playhead outside the selected clip", () => {
    const actual = resolveTrimAtPlayhead({ ...clip, playheadMs: 50 });
    expect(actual).toEqual({
      ok: false,
      note: "Move the playhead inside the selected clip, then Trim.",
    });
  });
});
