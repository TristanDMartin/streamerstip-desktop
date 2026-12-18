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

  it("plans 30s windows covering reaction-5min (cache still caps at 3)", () => {
    const starts = planMultiWindowSmoke({
      sourceDurationMs: REACTION_5MIN_DURATION_MS,
    });
    expect(starts[0]).toBe(0);
    expect(starts[1]).toBe(30_000);
    expect(starts.at(-1)).toBe(REACTION_5MIN_DURATION_MS - 30_000);
    expect(starts.length).toBeGreaterThan(PREVIEW_WINDOW_CACHE_CAP);
    expect(PREVIEW_WINDOW_CACHE_CAP).toBe(3);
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
