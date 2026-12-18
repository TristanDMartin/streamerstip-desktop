import { useEffect, useMemo, useRef, type RefObject } from "react";

import type { ExportCompositionSpec } from "../lib/exportCompositionSpec";
import {
  paintLightweightComposition,
  planLightweightComposition,
} from "../lib/lightweightComposition";

type CompositionCanvasProps = {
  sourceRef: RefObject<HTMLVideoElement | null>;
  spec: ExportCompositionSpec;
};

const SOURCE_EVENTS = [
  "loadedmetadata",
  "loadeddata",
  "canplay",
  "seeked",
  "timeupdate",
  "playing",
] as const;

export function CompositionCanvas({
  sourceRef,
  spec,
}: CompositionCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const plan = useMemo(
    () => planLightweightComposition(spec),
    [
      spec.layout,
      spec.facecam,
      spec.gameplay,
      spec.cameraSize,
      spec.cameraX,
      spec.cameraY,
      spec.maskShape,
    ],
  );
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    canvas.width = plan.canvas.width;
    canvas.height = plan.canvas.height;
    let frame = 0;
    let bound: HTMLVideoElement | null = null;
    const paintNow = () => {
      const ctx = canvas.getContext("2d");
      const video = sourceRef.current;
      if (ctx && video) {
        paintLightweightComposition(ctx, video, plan);
      }
    };
    const unbind = () => {
      if (!bound) {
        return;
      }
      for (const event of SOURCE_EVENTS) {
        bound.removeEventListener(event, paintNow);
      }
      bound = null;
    };
    const bind = (video: HTMLVideoElement | null) => {
      if (video === bound) {
        return;
      }
      unbind();
      bound = video;
      if (!video) {
        return;
      }
      for (const event of SOURCE_EVENTS) {
        video.addEventListener(event, paintNow);
      }
      if (video.paused && video.readyState >= 2 && Number.isFinite(video.currentTime)) {
        video.currentTime = video.currentTime;
      }
    };
    const tick = () => {
      bind(sourceRef.current);
      paintNow();
      frame = requestAnimationFrame(tick);
    };
    bind(sourceRef.current);
    paintNow();
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      unbind();
    };
  }, [plan, sourceRef]);
  return (
    <canvas
      ref={canvasRef}
      className="composition-canvas"
      data-testid="editor-vertical-preview"
      data-layout={plan.layout}
      data-webcam={plan.webcam ? "extracted" : "none"}
      data-mask={plan.webcam?.mask ?? "none"}
      data-preview-kind={plan.previewKind}
      aria-label="Vertical composition preview"
    />
  );
}
