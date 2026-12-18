import { describe, expect, it } from "vitest";
import {
  canDirectH264LoopbackPlayback,
  isHeavyLibraryPreviewSource,
  resolveClipPlayback,
} from "./clipPlayback";
import type { LibraryItem } from "../types";

function base(partial: Partial<LibraryItem> & Pick<LibraryItem, "id" | "kind" | "title">): LibraryItem {
  return {
    sourcePath: "E:/media/source.mp4",
    projectId: null,
    mediaId: null,
    width: 1920,
    height: 1080,
    durationMs: partial.durationMs ?? 45000,
    thumbnailPath: null,
    favorite: false,
    trashedAt: null,
    createdAt: "2026-12-03T00:00:00.000Z",
    missing: false,
    aspect: "horizontal",
    encounter: null,
    encounterId: null,
    encounterBounds: null,
    encounterFeedback: null,
    encounterDecision: null,
    ...partial,
  } as LibraryItem;
}

describe("resolveClipPlayback", () => {
  it("maps encounter versions to clip-relative ranges", () => {
    const item = base({
      id: "encounter:a",
      kind: "encounter",
      title: "Why is it black though?",
      durationMs: 10000,
      encounter: {
        id: "a",
        startSec: 1.5,
        endSec: 11.5,
        outcome: "recommended",
        reason: "fixture",
        editorial: {
          versions: [
            { id: "quick", label: "Quick Cut", startSec: 10.5, endSec: 11.5 },
            { id: "social", label: "Social Cut", startSec: 8.5, endSec: 11.5 },
            { id: "full", label: "Full Moment", startSec: 1.5, endSec: 11.5 },
          ],
        },
      },
    });
    expect(resolveClipPlayback(item).durationSec).toBeCloseTo(10, 5);
    expect(resolveClipPlayback(item, { versionId: "quick" }).durationSec).toBeCloseTo(1, 5);
    expect(resolveClipPlayback(item, { versionId: "social" }).range).toEqual({ startSec: 8.5, endSec: 11.5 });
  });

  it("treats rendered exports as 0..fileDuration clips", () => {
    const item = base({
      id: "export:h",
      kind: "export",
      title: "horizontal.mp4",
      durationMs: 10000,
      sourcePath: "E:/out/horizontal.mp4",
    });
    const resolved = resolveClipPlayback(item);
    expect(resolved.isSourceView).toBe(false);
    expect(resolved.range).toEqual({ startSec: 0, endSec: 10 });
  });

  it("marks original recordings as source view", () => {
    const item = base({
      id: "rec:1",
      kind: "recording",
      title: "vod.mp4",
      durationMs: 45000,
    });
    const resolved = resolveClipPlayback(item);
    expect(resolved.isSourceView).toBe(true);
    expect(resolved.durationSec).toBe(45);
  });
});

describe("isHeavyLibraryPreviewSource", () => {
  it("blocks long or huge original recordings but not exports", () => {
    expect(
      isHeavyLibraryPreviewSource({
        kind: "original",
        durationMs: 31 * 60 * 1000,
        sizeBytes: 1_000_000_000,
      }),
    ).toBe(true);
    expect(
      isHeavyLibraryPreviewSource({
        kind: "export",
        durationMs: 31 * 60 * 1000,
      }),
    ).toBe(false);
    expect(
      isHeavyLibraryPreviewSource({
        kind: "original",
        durationMs: 10 * 60 * 1000,
        sizeBytes: 500_000_000,
      }),
    ).toBe(false);
    expect(
      isHeavyLibraryPreviewSource({
        kind: "original",
        durationMs: 10 * 60 * 1000,
        sizeBytes: 8_000_000_000,
      }),
    ).toBe(true);
  });

  it("fails closed when original size is unknown (PERF-002)", () => {
    expect(
      isHeavyLibraryPreviewSource({
        kind: "original",
        durationMs: 10 * 60 * 1000,
      }),
    ).toBe(true);
    expect(
      isHeavyLibraryPreviewSource({
        kind: "original",
        durationMs: 10 * 60 * 1000,
        sizeBytes: 0,
      }),
    ).toBe(true);
    expect(
      isHeavyLibraryPreviewSource({
        kind: "recording",
        durationMs: 60_000,
        sizeBytes: null,
      }),
    ).toBe(true);
  });
});

describe("canDirectH264LoopbackPlayback", () => {
  it("allows reaction-5min class H.264/AAC under heavy thresholds", () => {
    expect(
      canDirectH264LoopbackPlayback({
        videoCodec: "h264",
        audioCodec: "aac",
        durationMs: 300_476,
        sizeBytes: 1_300_000_000,
      }),
    ).toBe(true);
  });

  it("keeps unknown-size sources off direct playback", () => {
    for (const sizeBytes of [undefined, null, 0, NaN]) {
      expect(canDirectH264LoopbackPlayback({ videoCodec: "h264", durationMs: 300476, sizeBytes })).toBe(false);
    }
  });

  it("rejects non-H.264 and oversize/long sources", () => {
    expect(
      canDirectH264LoopbackPlayback({
        videoCodec: "hevc",
        audioCodec: "aac",
        durationMs: 60_000,
        sizeBytes: 100_000_000,
      }),
    ).toBe(false);
    expect(
      canDirectH264LoopbackPlayback({
        videoCodec: "h264",
        audioCodec: "aac",
        durationMs: 31 * 60 * 1000,
        sizeBytes: 100_000_000,
      }),
    ).toBe(false);
    expect(
      canDirectH264LoopbackPlayback({
        videoCodec: "h264",
        audioCodec: "aac",
        durationMs: 60_000,
        sizeBytes: 8_000_000_000,
      }),
    ).toBe(false);
  });
});
