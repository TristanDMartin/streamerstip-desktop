import type { GalleryAspect } from "./resultsGallery";

export const GALLERY_THUMBNAIL_CACHE_PREFIX = "tippy-gallery-thumb:";
export const GALLERY_THUMBNAIL_PREP_LABEL = "Preparing preview";

export type GalleryThumbnailState = "ready" | "preparing" | "missing";

export interface GalleryThumbnailSource {
  momentPreviewPath: string | null;
  mediaThumbnailPath: string | null;
  cachedStill: string | null;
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
  const uniqueMoment = uniqueClipStillPath(
    source.momentPreviewPath,
    source.mediaThumbnailPath,
  );
  if (uniqueMoment) {
    return { state: "ready", path: uniqueMoment };
  }
  return { state: "preparing", path: null };
}

export function gallerySeekMs(startMs: number, endMs: number): number {
  const start = Math.max(0, startMs);
  const end = Math.max(start + 200, endMs);
  return Math.round(start + (end - start) * 0.35);
}

export function galleryCardAspectRatio(aspect: GalleryAspect): "9 / 16" | "16 / 9" {
  return aspect === "horizontal" ? "16 / 9" : "9 / 16";
}
