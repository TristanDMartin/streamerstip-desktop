import { describe, expect, it } from "vitest";

import type { Moment, Project } from "../types";
import {
  rangeEvidenceKey,
  rangeSampleTimesMs,
} from "./highlightFrameEvidence";
import { pendingHighlightSampleRanges } from "./useHighlightRangeEvidence";

function moment(
  id: string,
  startMs: number,
  endMs: number,
): Moment {
  return {
    momentId: id,
    mediaId: "media_unseen",
    startMs,
    endMs,
    usableMs: endMs - startMs,
    category: "Recommended",
    quote: "Beat",
    explanation: "Beat",
    previewPath: null,
    scores: {
      hookStrength: 0.5,
      emotion: 0.5,
      clarity: 0.5,
      payoff: 0.5,
      pacing: 0.5,
      standaloneContext: 0.5,
    },
  };
}

function project(moments: Moment[]): Project {
  return {
    schemaVersion: 1,
    projectId: "proj_unseen_ranges",
    name: "Unseen ranges",
    ownerId: "owner",
    createdAt: "2026-12-18T00:00:00.000Z",
    updatedAt: "2026-12-18T00:00:00.000Z",
    media: [
      {
        mediaId: "media_unseen",
        originalPath: "C:\\data\\source.mp4",
        fileName: "source.mp4",
        proxyPath: null,
        audioPath: null,
        thumbnailPath: null,
        previewPath: null,
        waveform: [],
        probe: {
          durationMs: 2_400_000,
          width: 1920,
          height: 1080,
          frameRate: 60,
          videoCodec: "h264",
          audioCodec: "aac",
          sizeBytes: 9_000_000_000,
        },
        importedAt: "2026-12-18T00:00:00.000Z",
        sourceBytes: 9_000_000_000,
        scenes: [],
        silences: [],
        webcamGeometry: null,
      },
    ],
    sequences: [],
    transcript: { mediaId: "media_unseen", segments: [] },
    moments,
    jobs: [],
    actions: [],
    exports: [],
    brandProfile: {},
    tippyContext: { privacyMode: "local_first", versions: [] },
  };
}

describe("pendingHighlightSampleRanges", () => {
  it("keeps sampling after the first ranges receive hashes", () => {
    const ranges = [
      moment("range-a", 12_000, 22_000),
      moment("range-b", 35_000, 45_000),
      moment("range-c", 88_000, 98_000),
      moment("range-d", 140_000, 150_000),
      moment("range-e", 210_000, 220_000),
    ];
    const saved = project(ranges);
    const firstPass = pendingHighlightSampleRanges(saved, {});
    expect(firstPass.map((range) => range.startMs)).toEqual([
      12_000, 35_000, 88_000, 140_000, 210_000,
    ]);
    const filled = (startMs: number, endMs: number) =>
      rangeSampleTimesMs(startMs, endMs).map((_, index) => `h${startMs}-${index}`);
    const afterFirstTwo = pendingHighlightSampleRanges(saved, {
      [rangeEvidenceKey("media_unseen", 12_000, 22_000)]: {
        frameHashes: filled(12_000, 22_000),
      },
      [rangeEvidenceKey("media_unseen", 35_000, 45_000)]: {
        frameHashes: filled(35_000, 45_000),
      },
    });
    expect(afterFirstTwo.map((range) => range.startMs)).toEqual([
      88_000, 140_000, 210_000,
    ]);
    const shortHashes = pendingHighlightSampleRanges(saved, {
      [rangeEvidenceKey("media_unseen", 12_000, 22_000)]: {
        frameHashes: ["aaa", "bbb", "ccc", "ddd", "eee"],
      },
    });
    expect(shortHashes.map((range) => range.startMs)).toContain(12_000);
  });
});
