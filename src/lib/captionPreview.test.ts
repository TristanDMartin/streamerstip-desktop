import { describe, expect, it } from "vitest";
import {
  ASS_ACTIVE_OPEN,
  captionFrameAt,
  captionPreviewTokens,
  classicFallbackReason,
  clipRelativeWordsFromTranscript,
  clipWordTimes,
} from "./captionPreview";

describe("captionPreview", () => {
  it("matches renderer clip-relative times and yellow active word", () => {
    const words = clipRelativeWordsFromTranscript({
      sourceInMs: 95_300,
      sourceOutMs: 113_300,
      segments: [
        {
          segmentId: "a",
          startMs: 95_330,
          endMs: 96_150,
          text: "Wait, what just happened?",
          speaker: null,
          profanity: false,
          words: [
            { startMs: 95_330, endMs: 95_490, text: "Wait," },
            { startMs: 95_610, endMs: 95_690, text: "what" },
            { startMs: 95_690, endMs: 95_850, text: "just" },
            { startMs: 95_850, endMs: 96_150, text: "happened?" },
          ],
        },
      ],
    });
    expect(words[0].startSec).toBeCloseTo(0.03, 3);
    expect(clipWordTimes([{ word: "x", startSec: -0.2, endSec: 0.1 }], 18)[0].startSec).toBe(0);
    const frame = captionFrameAt(words, 0.33);
    expect(frame.activeWord).toBe("what");
    expect(frame.text).toContain(ASS_ACTIVE_OPEN);
    const tokens = captionPreviewTokens(frame);
    expect(tokens.some((token) => token.active && token.text === "what")).toBe(true);
    expect(classicFallbackReason(words.length > 0)).toBeNull();
    expect(classicFallbackReason(false)).toContain("Classic phrase fallback");
  });

  it("does not treat phrase captions as word timestamps", () => {
    const words = clipRelativeWordsFromTranscript({
      sourceInMs: 95_300,
      sourceOutMs: 113_300,
      segments: [
        {
          segmentId: "cue",
          startMs: 95_330,
          endMs: 96_150,
          text: "Wait, what just happened?",
          speaker: null,
          profanity: false,
          words: [],
        },
      ],
    });
    expect(words).toEqual([]);
    expect(captionFrameAt(words, 0.33).activeWord).toBeNull();
  });
});
