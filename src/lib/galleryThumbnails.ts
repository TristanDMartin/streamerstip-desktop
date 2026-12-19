import type { GalleryAspect } from "./resultsGallery";

export const GALLERY_THUMBNAIL_CACHE_PREFIX = "tippy-gallery-thumb-v3:";
export const GALLERY_THUMBNAIL_PREP_LABEL = "Preparing preview";

export type GalleryThumbnailState = "ready" | "preparing" | "missing";

export interface GalleryThumbnailSource {
  momentPreviewPath: string | null;
  mediaThumbnailPath: string | null;
  cachedStill: string | null;
  capturePending?: boolean;
}

const STILL_EXT = /\.(jpe?g|png|webp|gif)$/i;

export function isStillImagePath(path: string | null | undefined): boolean {
  const value = path?.trim() ?? "";
  if (!value) {
    return false;
  }
  return (
    value.startsWith("data:image/") ||
    STILL_EXT.test(value) ||
    value.startsWith("blob:")
  );
}

export function galleryThumbnailCacheKey(input: {
  projectId: string;
  momentId: string;
  aspect: GalleryAspect;
  startMs: number;
  endMs: number;
  layout: string;
}): string {
  return [
    GALLERY_THUMBNAIL_CACHE_PREFIX,
    input.projectId,
    input.momentId,
    input.aspect,
    String(input.startMs),
    String(input.endMs),
    input.layout,
  ].join(":");
}

export function readCachedGalleryStill(
  key: string,
  storage: Pick<Storage, "getItem"> = sessionStorage,
): string | null {
  try {
    const value = storage.getItem(key)?.trim() ?? "";
    return value.startsWith("data:image/") ? value : null;
  } catch {
    return null;
  }
}

export function writeCachedGalleryStill(
  key: string,
  dataUrl: string,
  storage: Pick<Storage, "setItem"> = sessionStorage,
): void {
  if (!dataUrl.startsWith("data:image/")) {
    return;
  }
  try {
    storage.setItem(key, dataUrl);
  } catch {
    // Session cache is best-effort; gallery still shows a preparation state.
  }
}

export function normalizeStillPath(path: string | null | undefined): string {
  return (path ?? "").trim().replace(/\\/g, "/").toLowerCase();
}

export function isSharedRecordingStill(
  path: string | null | undefined,
  mediaThumbnailPath: string | null | undefined,
): boolean {
  const still = normalizeStillPath(path);
  const shared = normalizeStillPath(mediaThumbnailPath);
  return Boolean(still) && Boolean(shared) && still === shared;
}

export function uniqueClipStillPath(
  path: string | null | undefined,
  mediaThumbnailPath: string | null | undefined,
): string | null {
  if (!isStillImagePath(path) || isSharedRecordingStill(path, mediaThumbnailPath)) {
    return null;
  }
  return path?.trim() || null;
}

export function resolveGalleryThumbnail(
  source: GalleryThumbnailSource,
): { state: GalleryThumbnailState; path: string | null } {
  if (isStillImagePath(source.cachedStill)) {
    return { state: "ready", path: source.cachedStill };
  }
  if (source.capturePending) {
    return { state: "preparing", path: null };
  }
  const uniqueMoment = uniqueClipStillPath(
    source.momentPreviewPath,
    source.mediaThumbnailPath,
  );
  if (uniqueMoment) {
    return { state: "ready", path: uniqueMoment };
  }
  return { state: "preparing", path: null };
}

export const GALLERY_SEEK_FRACTIONS = [0.22, 0.36, 0.5, 0.64, 0.78] as const;

export function gallerySeekMs(startMs: number, endMs: number): number {
  const start = Math.max(0, startMs);
  const end = Math.max(start + 200, endMs);
  return Math.round(start + (end - start) * 0.5);
}

export function gallerySeekCandidatesMs(startMs: number, endMs: number): number[] {
  const start = Math.max(0, startMs);
  const end = Math.max(start + 200, endMs);
  const span = end - start;
  return GALLERY_SEEK_FRACTIONS.map((fraction) =>
    Math.round(start + span * fraction),
  );
}

export function gallerySeekCandidatesSec(
  startSec: number,
  endSec: number,
): number[] {
  return gallerySeekCandidatesMs(
    Math.round(startSec * 1000),
    Math.round(endSec * 1000),
  ).map((value) => value / 1000);
}

export function gallerySeeksInsideRange(
  seekSecs: readonly number[],
  startSec: number,
  endSec: number,
): number[] {
  const start = Math.max(0, startSec);
  const end = Math.max(start, endSec);
  return seekSecs.filter(
    (value) => Number.isFinite(value) && value >= start && value <= end,
  );
}

export const DARK_STILL_MEAN = 22;
export const FLAT_STILL_VARIANCE = 18;

export function stillLuminanceMean(data: Uint8ClampedArray): number {
  if (data.length < 16) {
    return 0;
  }
  let sum = 0;
  let count = 0;
  for (let i = 0; i < data.length; i += 16) {
    sum += 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!;
    count += 1;
  }
  return count ? sum / count : 0;
}

export function scoreStillPixels(data: Uint8ClampedArray): number {
  if (data.length < 16) {
    return 0;
  }
  let sum = 0;
  let sumSq = 0;
  let count = 0;
  for (let i = 0; i < data.length; i += 16) {
    const luminance =
      0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!;
    sum += luminance;
    sumSq += luminance * luminance;
    count += 1;
  }
  if (!count) {
    return 0;
  }
  const mean = sum / count;
  if (mean < DARK_STILL_MEAN) {
    return 0;
  }
  const variance = sumSq / count - mean * mean;
  if (variance < FLAT_STILL_VARIANCE) {
    return variance * 0.05;
  }
  return variance;
}

export function galleryCardAspectRatio(aspect: GalleryAspect): "9 / 16" | "16 / 9" {
  return aspect === "horizontal" ? "16 / 9" : "9 / 16";
}
