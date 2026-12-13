import { describe, expect, it } from "vitest";
import {
  PREVIEW_WINDOW_CACHE_CAP,
  createPreviewWindowCache,
  evictPreviewWindowCacheExcept,
  lookupPreviewWindowCache,
  planMultiWindowSmoke,
  touchPreviewWindowCache,
} from "./previewWindowCache";
import { REACTION_5MIN_DURATION_MS } from "./longformSmokeHarness";

describe("previewWindowCache", () => {
  it("caps entries and evicts least-recently used", () => {
    let cache = createPreviewWindowCache(2);
    cache = touchPreviewWindowCache(cache, 0, "a.mp4", 1, 1000);
    cache = touchPreviewWindowCache(cache, 120_000, "b.mp4", 2, 2000);
    cache = touchPreviewWindowCache(cache, 240_000, "c.mp4", 3, 3000);
    expect(cache.entries).toHaveLength(2);
    expect(cache.entries.map((e) => e.windowStartMs)).toEqual([240_000, 120_000]);
    expect(lookupPreviewWindowCache(cache, 10_000)).toBeNull();
    expect(lookupPreviewWindowCache(cache, 130_000)?.path).toBe("b.mp4");
  });

  it("plans three windows for reaction-5min", () => {
    const starts = planMultiWindowSmoke({
      sourceDurationMs: REACTION_5MIN_DURATION_MS,
    });
    expect(starts).toEqual([0, 120_000, 180_476]);
    expect(starts.length).toBeLessThanOrEqual(PREVIEW_WINDOW_CACHE_CAP);
  });

  it("can evict all but keep list", () => {
    let cache = createPreviewWindowCache(3);
    cache = touchPreviewWindowCache(cache, 0, "a.mp4", 1, 1);
    cache = touchPreviewWindowCache(cache, 120_000, "b.mp4", 2, 2);
    cache = evictPreviewWindowCacheExcept(cache, [120_000]);
    expect(cache.entries).toHaveLength(1);
    expect(cache.entries[0].windowStartMs).toBe(120_000);
  });
});
