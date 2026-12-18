import { useEffect, useRef } from "react";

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
  layout,
  aspect,
  onReady,
}: {
  src: string;
  seekSec: number;
  layout: AssemblyLayout;
  aspect: GalleryAspect;
  onReady: (dataUrl: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) {
      return;
    }
    let cancelled = false;
    const capture = () => {
      if (cancelled || video.videoWidth < 2) {
        return;
      }
      const canvas = document.createElement("canvas");
      const size = aspect === "horizontal" ? HORIZONTAL_STILL : VERTICAL_STILL;
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        return;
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
        onReady(canvas.toDataURL("image/jpeg", 0.72));
      } catch {
        // Tainted or empty canvas stays in the preparation state.
      }
    };
    const onSeeked = () => capture();
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("loadeddata", () => {
      const duration = Number.isFinite(video.duration) ? video.duration : seekSec;
      video.currentTime = Math.max(0, Math.min(seekSec, Math.max(0, duration - 0.05)));
    });
    video.src = src;
    video.load();
    return () => {
      cancelled = true;
      video.removeEventListener("seeked", onSeeked);
      video.removeAttribute("src");
    };
  }, [
    aspect,
    layout.cameraSize,
    layout.cameraX,
    layout.cameraY,
    layout.facecam,
    layout.gameplay,
    layout.layout,
    onReady,
    seekSec,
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
