import type { GalleryAspect } from "./resultsGallery";

export const GALLERY_THUMBNAIL_CACHE_PREFIX = "tippy-gallery-thumb-v3:";
export const GALLERY_LAYOUT_REVISION = "portrait-v2";
export const GALLERY_THUMBNAIL_PREP_LABEL = "Preparing preview";
export const GALLERY_THUMBNAIL_FAIL_LABEL = "Preview unavailable. Try again.";
export const GALLERY_PREVIEW_RETRY_LIMIT = 8;
export const GALLERY_STILL_CAPTURE_TIMEOUT_MS = 8000;

export type GalleryThumbnailState = "ready" | "preparing" | "failed" | "missing";

export interface GalleryThumbnailSource {
  momentPreviewPath: string | null;
  mediaThumbnailPath: string | null;
  cachedStill: string | null;
  capturePending?: boolean;
  captureFailed?: boolean;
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
  facecam?: string | null;
}): string {
  return [
    GALLERY_THUMBNAIL_CACHE_PREFIX,
    input.projectId,
    input.momentId,
    input.aspect,
    String(input.startMs),
    String(input.endMs),
    input.layout,
    (input.facecam ?? "").trim() || "-",
    GALLERY_LAYOUT_REVISION,
  ].join(":");
}

function galleryStillStorages(
  storage?: Pick<Storage, "getItem">,
): Array<Pick<Storage, "getItem">> {
  if (storage) {
    return [storage];
  }
  const stores: Array<Pick<Storage, "getItem">> = [];
  try {
    stores.push(localStorage);
  } catch {
    // localStorage can be unavailable in locked-down previews.
  }
  try {
    stores.push(sessionStorage);
  } catch {
    // sessionStorage is optional once localStorage holds the still.
  }
  return stores;
}

export function readCachedGalleryStill(
  key: string,
  storage?: Pick<Storage, "getItem">,
): string | null {
  for (const store of galleryStillStorages(storage)) {
    try {
      const value = store.getItem(key)?.trim() ?? "";
      if (value.startsWith("data:image/")) {
        return value;
      }
    } catch {
      // Try the next store.
    }
  }
  return null;
}

export function writeCachedGalleryStill(
  key: string,
  dataUrl: string,
  storage?: Pick<Storage, "setItem">,
): void {
  if (!dataUrl.startsWith("data:image/")) {
    return;
  }
  const stores = storage
    ? [storage]
    : galleryStillStorages().filter(
        (store): store is Storage => "setItem" in store,
      );
  for (const store of stores) {
    try {
      store.setItem(key, dataUrl);
    } catch {
      // Persistent cache is best-effort; a unique clip still can still show.
    }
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

export function galleryStillIsReady(input: {
  cachedStill?: string | null;
  momentPreviewPath?: string | null;
  mediaThumbnailPath?: string | null;
}): boolean {
  if (isStillImagePath(input.cachedStill)) {
    return true;
  }
  return Boolean(
    uniqueClipStillPath(input.momentPreviewPath, input.mediaThumbnailPath),
  );
}

export function galleryStillNeedsCapture(input: {
  aspect: GalleryAspect;
  cachedStill?: string | null;
  momentPreviewPath?: string | null;
  mediaThumbnailPath?: string | null;
}): boolean {
  if (isStillImagePath(input.cachedStill)) {
    return false;
  }
  if (input.aspect === "vertical") {
    return true;
  }
  return !galleryStillIsReady(input);
}

export function resolveGalleryThumbnail(
  source: GalleryThumbnailSource,
): { state: GalleryThumbnailState; path: string | null } {
  if (isStillImagePath(source.cachedStill)) {
    return { state: "ready", path: source.cachedStill };
  }
  const uniqueMoment = uniqueClipStillPath(
    source.momentPreviewPath,
    source.mediaThumbnailPath,
  );
  if (uniqueMoment) {
    return { state: "ready", path: uniqueMoment };
  }
  if (source.captureFailed) {
    return { state: "failed", path: null };
  }
  if (source.capturePending) {
    return { state: "preparing", path: null };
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
