import { describe, expect, it } from "vitest";

import {
  NO_CONTENT_TO_PLAY,
  clipEndMs,
  compositionAudioClips,
  compositionDurationMs,
  compositionVideoClips,
  hasPlayableContent,
  resolveCompositionAt,
  sourceMsAtTimeline,
} from "./timelineCompositionPlayback";

const v1 = {
  track: "v1",
  clipId: "c1",
  mediaId: "m1",
  sourceInMs: 0,
  sourceOutMs: 4000,
  timelineInMs: 0,
};
const v2 = {
  track: "v2",
  clipId: "c2",
  mediaId: "m1",
  sourceInMs: 2000,
  sourceOutMs: 6000,
  timelineInMs: 2000,
};
const a1 = {
  track: "a1",
  clipId: "c3",
  mediaId: "m1",
  sourceInMs: 0,
  sourceOutMs: 6000,
  timelineInMs: 0,
};

describe("timelineCompositionPlayback", () => {
  it("drives multi-track composition from remaining video after V1 delete", () => {
    const clips = [v2, a1];
    expect(compositionVideoClips(clips).map((c) => c.track)).toEqual(["v2"]);
    expect(resolveCompositionAt(clips, 2500).kind).toBe("video");
    expect(resolveCompositionAt(clips, 2500)).toMatchObject({
      kind: "video",
      sourceMs: 2500,
      clip: expect.objectContaining({ track: "v2" }),
    });
    expect(resolveCompositionAt(clips, 500).kind).toBe("audio");
  });

  it("plays audio-only sequences", () => {
    const clips = [a1];
    expect(compositionVideoClips(clips)).toEqual([]);
    expect(compositionAudioClips(clips)).toHaveLength(1);
    expect(resolveCompositionAt(clips, 1000)).toMatchObject({
      kind: "audio",
      sourceMs: 1000,
    });
    expect(hasPlayableContent(clips)).toBe(true);
  });

  it("treats empty gaps as black-canvas gap while duration continues", () => {
    // Video only in second half; first half is gap (audio removed too).
    const clips = [v2];
    expect(compositionDurationMs(clips)).toBe(clipEndMs(v2));
    expect(resolveCompositionAt(clips, 500).kind).toBe("gap");
    expect(resolveCompositionAt(clips, 2500).kind).toBe("video");
  });

  it("reports empty timeline with no content to play", () => {
    expect(hasPlayableContent([])).toBe(false);
    expect(resolveCompositionAt([], 0).kind).toBe("empty");
    expect(NO_CONTENT_TO_PLAY).toBe("No content to play");
  });

  it("maps timeline playhead into source for edited clips", () => {
    expect(sourceMsAtTimeline(v2, 2000)).toBe(2000);
    expect(sourceMsAtTimeline(v2, 3500)).toBe(3500);
  });

  it("prefers lower video track when layers overlap (composition stack)", () => {
    const clips = [v1, { ...v2, timelineInMs: 0, sourceInMs: 0, sourceOutMs: 3000 }];
    expect(resolveCompositionAt(clips, 1000)).toMatchObject({
      kind: "video",
      clip: expect.objectContaining({ track: "v1" }),
    });
  });
});
