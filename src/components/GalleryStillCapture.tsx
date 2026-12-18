import { useEffect, useRef } from "react";

import {
  gallerySeeksInsideRange,
  scoreStillPixels,
} from "../lib/galleryThumbnails";
import { previewAndRenderSpec } from "../lib/generateComposition";
import {
  paintLightweightComposition,
  planLightweightComposition,
} from "../lib/lightweightComposition";
import type { AssemblyLayout } from "../types";
import type { GalleryAspect } from "../lib/resultsGallery";

const VERTICAL_STILL = { width: 270, height: 480 };
const HORIZONTAL_STILL = { width: 480, height: 270 };

export function GalleryStillCapture({
  src,
  seekSec,
  seekSecs,
  rangeStartSec,
  rangeEndSec,
  layout,
  aspect,
  onReady,
}: {
  src: string;
  seekSec?: number;
  seekSecs?: number[];
  rangeStartSec?: number;
  rangeEndSec?: number;
  layout: AssemblyLayout;
  aspect: GalleryAspect;
  onReady: (dataUrl: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const rawCandidates = (seekSecs?.length ? seekSecs : [seekSec ?? 0]).filter(
    (value) => Number.isFinite(value),
  );
  const candidates =
    rangeStartSec != null && rangeEndSec != null
      ? gallerySeeksInsideRange(rawCandidates, rangeStartSec, rangeEndSec)
      : rawCandidates;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src || !candidates.length) {
      return;
    }
    let cancelled = false;
    let index = 0;
    let bestScore = -1;
    let bestUrl = "";
    const paint = (): { url: string; score: number } | null => {
      if (cancelled || video.videoWidth < 2) {
        return null;
      }
      const canvas = document.createElement("canvas");
      const size = aspect === "horizontal" ? HORIZONTAL_STILL : VERTICAL_STILL;
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        return null;
      }
      if (aspect === "horizontal") {
        ctx.drawImage(video, 0, 0, size.width, size.height);
      } else {
        const spec = previewAndRenderSpec(layout);
        paintLightweightComposition(
          ctx,
          video,
          planLightweightComposition(spec, size),
        );
      }
      try {
        const pixels = ctx.getImageData(0, 0, size.width, size.height).data;
        return {
          url: canvas.toDataURL("image/jpeg", 0.72),
          score: scoreStillPixels(pixels),
        };
      } catch {
        return null;
      }
    };
    const seekNext = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      const target = candidates[index] ?? 0;
      if (!duration || target < 0 || target > duration - 0.05) {
        index += 1;
        if (index < candidates.length) {
          seekNext();
          return;
        }
        if (bestUrl) {
          onReadyRef.current(bestUrl);
        }
        return;
      }
      video.currentTime = target;
    };
    const onSeeked = () => {
      const captured = paint();
      if (captured && captured.score >= bestScore) {
        bestScore = captured.score;
        bestUrl = captured.url;
      }
      index += 1;
      if (index < candidates.length) {
        seekNext();
        return;
      }
      if (bestUrl) {
        onReadyRef.current(bestUrl);
      }
    };
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("loadeddata", seekNext);
    video.src = src;
    video.load();
    return () => {
      cancelled = true;
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("loadeddata", seekNext);
      video.removeAttribute("src");
    };
  }, [
    aspect,
    candidates.join(","),
    layout.cameraSize,
    layout.cameraX,
    layout.cameraY,
    layout.facecam,
    layout.gameplay,
    layout.layout,
    rangeEndSec,
    rangeStartSec,
    src,
  ]);

  return (
    <video
      ref={videoRef}
      className="gallery-still-capture"
      data-gallery-capture="true"
      crossOrigin="anonymous"
      muted
      playsInline
      preload="auto"
      aria-hidden="true"
    />
  );
}
