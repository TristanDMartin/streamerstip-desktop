import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

import {
  GALLERY_THUMBNAIL_FAIL_LABEL,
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
  unavailable = false,
  onReady,
  onFailed,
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
  unavailable?: boolean;
  onReady?: (dataUrl: string) => void;
  onFailed?: () => void;
  testId?: string;
}) {
  const uniqueStill = uniqueClipStillPath(stillPath, sharedStillPath);
  const [captured, setCaptured] = useState(
    () => readCachedGalleryStill(cacheKey) ?? "",
  );
  useEffect(() => {
    setCaptured(readCachedGalleryStill(cacheKey) ?? "");
  }, [cacheKey]);
  const [failed, setFailed] = useState(unavailable);
  useEffect(() => {
    if (unavailable) {
      setFailed(true);
    }
  }, [unavailable]);
  const compositionStill =
    captured || readCachedGalleryStill(cacheKey) || "";
  const ready = compositionStill || uniqueStill || "";
  const shouldCapture =
    Boolean(capture && captureSrc && !failed && !unavailable) &&
    !compositionStill &&
    (aspect === "vertical" || !uniqueStill);
  const captureNode = shouldCapture ? (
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
      onFailed={() => {
        setFailed(true);
        onFailed?.();
      }}
    />
  ) : null;
  if (ready) {
    return (
      <>
        <img
          src={stillSrc(ready) ?? ready}
          alt=""
          loading="lazy"
          decoding="async"
          data-testid={testId}
        />
        {captureNode}
      </>
    );
  }
  return (
    <>
      <span data-testid={testId}>
        {failed || unavailable
          ? GALLERY_THUMBNAIL_FAIL_LABEL
          : GALLERY_THUMBNAIL_PREP_LABEL}
      </span>
      {captureNode}
    </>
  );
}
