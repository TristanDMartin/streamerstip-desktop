import { describe, expect, it } from "vitest";

import {
  galleryCardAspectRatio,
  gallerySeekCandidatesMs,
  gallerySeekCandidatesSec,
  gallerySeekMs,
  gallerySeeksInsideRange,
  galleryStillIsReady,
  galleryStillNeedsCapture,
  galleryThumbnailCacheKey,
  isStillImagePath,
  readCachedGalleryStill,
  resolveGalleryThumbnail,
  writeCachedGalleryStill,
} from "./galleryThumbnails";

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => {
      data.delete(key);
    },
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

describe("gallery thumbnails", () => {
  it("uses cached composition stills before source frames", () => {
    expect(
      resolveGalleryThumbnail({
        momentPreviewPath: "/tmp/moment.jpg",
        mediaThumbnailPath: "/tmp/media.jpg",
        cachedStill: "data:image/jpeg;base64,abc",
      }),
    ).toEqual({ state: "ready", path: "data:image/jpeg;base64,abc" });
  });

  it("shows a preparation state instead of a black placeholder", () => {
    expect(
      resolveGalleryThumbnail({
        momentPreviewPath: null,
        mediaThumbnailPath: null,
        cachedStill: null,
      }),
    ).toEqual({ state: "preparing", path: null });
    expect(isStillImagePath("/tmp/clip.mp4")).toBe(false);
    expect(isStillImagePath("/tmp/clip.jpg")).toBe(true);
  });

  it("rejects the shared recording still for every clip", () => {
    expect(
      resolveGalleryThumbnail({
        momentPreviewPath: "/tmp/recording-thumb.png",
        mediaThumbnailPath: "/tmp/recording-thumb.png",
        cachedStill: null,
      }),
    ).toEqual({ state: "preparing", path: null });
    expect(
      resolveGalleryThumbnail({
        momentPreviewPath: null,
        mediaThumbnailPath: "/tmp/recording-thumb.png",
        cachedStill: null,
      }),
    ).toEqual({ state: "preparing", path: null });
    expect(
      resolveGalleryThumbnail({
        momentPreviewPath: "/tmp/clip-164.jpg",
        mediaThumbnailPath: "/tmp/recording-thumb.png",
        cachedStill: null,
      }),
    ).toEqual({ state: "ready", path: "/tmp/clip-164.jpg" });
    expect(
      resolveGalleryThumbnail({
        momentPreviewPath: "/tmp/clip-164.jpg",
        mediaThumbnailPath: "/tmp/recording-thumb.png",
        cachedStill: null,
        capturePending: true,
      }),
    ).toEqual({ state: "ready", path: "/tmp/clip-164.jpg" });
    expect(
      resolveGalleryThumbnail({
        momentPreviewPath: null,
        mediaThumbnailPath: "/tmp/recording-thumb.png",
        cachedStill: null,
        captureFailed: true,
      }),
    ).toEqual({ state: "failed", path: null });
  });

  it("recaptures vertical stills after recovered geometry even if a source still exists", () => {
    expect(
      galleryStillNeedsCapture({
        aspect: "vertical",
        cachedStill: null,
        momentPreviewPath: "/tmp/clip-164.jpg",
        mediaThumbnailPath: "/tmp/recording-thumb.png",
      }),
    ).toBe(true);
    expect(
      galleryStillNeedsCapture({
        aspect: "vertical",
        cachedStill: "data:image/jpeg;base64,abc",
        momentPreviewPath: "/tmp/clip-164.jpg",
        mediaThumbnailPath: "/tmp/recording-thumb.png",
      }),
    ).toBe(false);
    expect(
      galleryStillNeedsCapture({
        aspect: "horizontal",
        cachedStill: null,
        momentPreviewPath: "/tmp/clip-164.jpg",
        mediaThumbnailPath: "/tmp/recording-thumb.png",
      }),
    ).toBe(false);
  });

  it("treats a unique clip still or cached still as ready", () => {
    expect(
      galleryStillIsReady({
        cachedStill: "data:image/jpeg;base64,abc",
        momentPreviewPath: null,
        mediaThumbnailPath: "/tmp/recording-thumb.png",
      }),
    ).toBe(true);
    expect(
      galleryStillIsReady({
        cachedStill: null,
        momentPreviewPath: "/tmp/clip-164.jpg",
        mediaThumbnailPath: "/tmp/recording-thumb.png",
      }),
    ).toBe(true);
    expect(
      galleryStillIsReady({
        cachedStill: null,
        momentPreviewPath: "/tmp/recording-thumb.png",
        mediaThumbnailPath: "/tmp/recording-thumb.png",
      }),
    ).toBe(false);
  });

  it("keys stills by clip, format, and layout", () => {
    expect(
      galleryThumbnailCacheKey({
        projectId: "proj",
        momentId: "enc_1",
        aspect: "vertical",
        startMs: 1000,
        endMs: 6000,
        layout: "gameplay",
      }),
    ).toContain("vertical");
    expect(
      galleryThumbnailCacheKey({
        projectId: "proj",
        momentId: "enc_1",
        aspect: "vertical",
        startMs: 1000,
        endMs: 6000,
        layout: "gameplay",
      }),
    ).toContain("portrait-v2");
    expect(
      galleryThumbnailCacheKey({
        projectId: "proj",
        momentId: "enc_1",
        aspect: "vertical",
        startMs: 1000,
        endMs: 6000,
        layout: "floating",
        facecam: "",
      }),
    ).not.toBe(
      galleryThumbnailCacheKey({
        projectId: "proj",
        momentId: "enc_1",
        aspect: "vertical",
        startMs: 1000,
        endMs: 6000,
        layout: "floating",
        facecam: "74,68,22,24",
      }),
    );
    expect(galleryCardAspectRatio("vertical")).toBe("9 / 16");
    expect(galleryCardAspectRatio("horizontal")).toBe("16 / 9");
    expect(gallerySeekMs(1000, 6000)).toBe(3500);
    expect(gallerySeekCandidatesMs(164000, 174000)).toEqual([
      166200,
      167600,
      169000,
      170400,
      171800,
    ]);
    expect(gallerySeekCandidatesMs(164000, 174000)).not.toContain(164000);
    expect(gallerySeekCandidatesMs(164000, 174000)).not.toContain(174000);
  });

  it("scores dark and flat stills below a textured interior frame", async () => {
    const { scoreStillPixels } = await import("./galleryThumbnails");
    const dark = new Uint8ClampedArray(64);
    const flat = new Uint8ClampedArray(64);
    const textured = new Uint8ClampedArray(64);
    for (let i = 0; i < 64; i += 4) {
      flat[i] = 80;
      flat[i + 1] = 80;
      flat[i + 2] = 80;
      flat[i + 3] = 255;
      textured[i] = i % 32 === 0 ? 40 : 210;
      textured[i + 1] = i % 32 === 0 ? 50 : 170;
      textured[i + 2] = i % 32 === 0 ? 60 : 30;
      textured[i + 3] = 255;
    }
    expect(scoreStillPixels(dark)).toBe(0);
    expect(scoreStillPixels(textured)).toBeGreaterThan(scoreStillPixels(flat));
  });

  it("drops still seeks that fall outside the card range", () => {
    const inside = gallerySeekCandidatesSec(3, 13);
    expect(gallerySeeksInsideRange(inside, 3, 13)).toEqual(inside);
    expect(gallerySeeksInsideRange([2.9, 3, 8, 13, 13.1], 3, 13)).toEqual([
      3, 8, 13,
    ]);
  });

  it("persists captured stills in the session cache", () => {
    const storage = memoryStorage();
    writeCachedGalleryStill("k", "data:image/jpeg;base64,xyz", storage);
    expect(readCachedGalleryStill("k", storage)).toBe("data:image/jpeg;base64,xyz");
    writeCachedGalleryStill("k", "not-an-image", storage);
    expect(readCachedGalleryStill("k", storage)).toBe("data:image/jpeg;base64,xyz");
  });
});
