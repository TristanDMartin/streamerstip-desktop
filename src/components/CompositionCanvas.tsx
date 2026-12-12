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
    const paint = () => {
      const ctx = canvas.getContext("2d");
      const video = sourceRef.current;
      if (ctx && video) {
        paintLightweightComposition(ctx, video, plan);
      }
      frame = requestAnimationFrame(paint);
    };
    frame = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(frame);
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
