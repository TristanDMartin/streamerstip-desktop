import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

import {
  GALLERY_THUMBNAIL_PREP_LABEL,
  readCachedGalleryStill,
  uniqueClipStillPath,
  writeCachedGalleryStill,
} from "../lib/galleryThumbnails";
import type { AssemblyLayout } from "../types";
import type { GalleryAspect } from "../lib/resultsGallery";
import { GalleryStillCapture } from "./GalleryStillCapture";

function stillSrc(path: string | null): string | null {
  if (!path) {
    return null;
  }
  if (
    path.startsWith("data:") ||
    path.startsWith("blob:") ||
    path.startsWith("asset:")
  ) {
    return path;
  }
  return convertFileSrc(path);
}

export function ClipStillThumb({
  stillPath,
  sharedStillPath = null,
  captureSrc = "",
  seekSec = 0,
  seekSecs,
  rangeStartSec,
  rangeEndSec,
  layout,
  aspect = "vertical",
  cacheKey,
  capture = false,
  onReady,
  testId,
}: {
  stillPath: string | null;
  sharedStillPath?: string | null;
  captureSrc?: string;
  seekSec?: number;
  seekSecs?: number[];
  rangeStartSec?: number;
  rangeEndSec?: number;
  layout: AssemblyLayout;
  aspect?: GalleryAspect;
  cacheKey: string;
  capture?: boolean;
  onReady?: (dataUrl: string) => void;
  testId?: string;
}) {
  const uniqueStill = uniqueClipStillPath(stillPath, sharedStillPath);
  const [captured, setCaptured] = useState(
    () => readCachedGalleryStill(cacheKey) ?? "",
  );
  useEffect(() => {
    const cached = readCachedGalleryStill(cacheKey);
    if (cached) {
      setCaptured(cached);
    }
  }, [cacheKey]);
  const capturePending = !captured && (capture || Boolean(captureSrc));
  const ready =
    captured ||
    (!capturePending && uniqueStill) ||
    readCachedGalleryStill(cacheKey) ||
    "";
  if (ready) {
    return (
      <img
        src={stillSrc(ready) ?? ready}
        alt=""
        loading="lazy"
        decoding="async"
        data-testid={testId}
      />
    );
  }
  return (
    <>
      <span data-testid={testId}>{GALLERY_THUMBNAIL_PREP_LABEL}</span>
      {capture && captureSrc ? (
        <GalleryStillCapture
          src={captureSrc}
          seekSec={seekSec}
          seekSecs={seekSecs}
          rangeStartSec={rangeStartSec}
          rangeEndSec={rangeEndSec}
          layout={layout}
          aspect={aspect}
          onReady={(dataUrl) => {
            writeCachedGalleryStill(cacheKey, dataUrl);
            setCaptured(dataUrl);
            onReady?.(dataUrl);
          }}
        />
      ) : null}
    </>
  );
}
