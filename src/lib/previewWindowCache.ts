import {
  PREVIEW_WINDOW_MS,
  alignPreviewWindowStart,
  previewWindowCovers,
  previewWindowCoversRange,
} from "./previewWindow";

/** Cap prepared windows retained client-side (3 covers a 5 min / 120 s smoke). */
export const PREVIEW_WINDOW_CACHE_CAP = 3;

export type PreviewWindowCacheEntry = {
  windowStartMs: number;
  path: string;
  lastUsedAt: number;
  generation: number;
};

export type PreviewWindowCache = {
  cap: number;
  entries: PreviewWindowCacheEntry[];
};

export function createPreviewWindowCache(
  cap: number = PREVIEW_WINDOW_CACHE_CAP,
): PreviewWindowCache {
  return { cap: Math.max(1, Math.floor(cap)), entries: [] };
}

export function touchPreviewWindowCache(
  cache: PreviewWindowCache,
  windowStartMs: number,
  path: string,
  generation: number,
  nowMs: number = Date.now(),
): PreviewWindowCache {
  const start = Math.max(0, Math.floor(windowStartMs));
  const next = cache.entries.filter((entry) => entry.windowStartMs !== start);
  next.push({
    windowStartMs: start,
    path,
    lastUsedAt: nowMs,
    generation,
  });
  next.sort((a, b) => b.lastUsedAt - a.lastUsedAt);
  return {
    cap: cache.cap,
    entries: next.slice(0, cache.cap),
  };
}

export function lookupPreviewWindowCache(
  cache: PreviewWindowCache,
  sourceMs: number,
  windowMs: number = PREVIEW_WINDOW_MS,
  endMs?: number,
): PreviewWindowCacheEntry | null {
  const hit = cache.entries.find((entry) =>
    endMs == null
      ? previewWindowCovers(sourceMs, entry.windowStartMs, windowMs)
      : previewWindowCoversRange(sourceMs, endMs, entry.windowStartMs, windowMs),
  );
  return hit ?? null;
}

export function evictPreviewWindowCacheExcept(
  cache: PreviewWindowCache,
  keepStarts: number[],
): PreviewWindowCache {
  const keep = new Set(keepStarts.map((value) => Math.max(0, Math.floor(value))));
  return {
    cap: cache.cap,
    entries: cache.entries.filter((entry) => keep.has(entry.windowStartMs)),
  };
}

/** Plan windows that cover a 5 min / 120 s multi-window smoke. */
export function planMultiWindowSmoke(input: {
  sourceDurationMs: number;
  windowMs?: number;
}): number[] {
  const windowMs = input.windowMs ?? PREVIEW_WINDOW_MS;
  const duration = Math.max(0, Math.floor(input.sourceDurationMs));
  if (duration <= 0) return [];
  const starts: number[] = [];
  let cursor = 0;
  while (cursor < duration) {
    const start = alignPreviewWindowStart(cursor, duration, windowMs);
    if (starts.length > 0 && starts[starts.length - 1] === start) break;
    starts.push(start);
    cursor = start + windowMs;
  }
  return starts;
}
