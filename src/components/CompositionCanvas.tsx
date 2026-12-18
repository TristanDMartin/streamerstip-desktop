import {
  useEffect,
  useMemo,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

import type { ExportCompositionSpec } from "../lib/exportCompositionSpec";
import {
  applyFloatingWebcamGesture,
  floatingPipRect,
  hitTestFloatingWebcam,
  type FloatingCameraControls,
  type FloatingHitKind,
} from "../lib/floatingWebcamInteraction";
import {
  paintLightweightComposition,
  planLightweightComposition,
} from "../lib/lightweightComposition";

type CompositionCanvasProps = {
  sourceRef: RefObject<HTMLVideoElement | null>;
  spec: ExportCompositionSpec;
  interactiveFloating?: boolean;
  onFloatingCameraChange?: (next: FloatingCameraControls) => void;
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
  interactiveFloating = false,
  onFloatingCameraChange,
}: CompositionCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gestureRef = useRef<{
    kind: Exclude<FloatingHitKind, null>;
    start: FloatingCameraControls;
    startPoint: { x: number; y: number };
  } | null>(null);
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
        if (
          interactiveFloating &&
          plan.layout === "floating" &&
          plan.webcam
        ) {
          drawFloatingHandles(ctx, plan.webcam.dest);
        }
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
  }, [plan, sourceRef, interactiveFloating]);

  const canInteract =
    interactiveFloating &&
    Boolean(onFloatingCameraChange) &&
    plan.layout === "floating" &&
    Boolean(plan.webcam);

  const pointerToCanvas = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return { x: 0, y: 0 };
    }
    const bounds = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(bounds.width, 1);
    const scaleY = canvas.height / Math.max(bounds.height, 1);
    return {
      x: (event.clientX - bounds.left) * scaleX,
      y: (event.clientY - bounds.top) * scaleY,
    };
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!canInteract || !onFloatingCameraChange) {
      return;
    }
    const point = pointerToCanvas(event);
    const rect = floatingPipRect({
      cameraSize: spec.cameraSize,
      cameraX: spec.cameraX,
      cameraY: spec.cameraY,
    }, plan.canvas);
    const kind = hitTestFloatingWebcam(point, rect);
    if (!kind) {
      return;
    }
    gestureRef.current = {
      kind,
      start: {
        cameraSize: spec.cameraSize,
        cameraX: spec.cameraX,
        cameraY: spec.cameraY,
      },
      startPoint: point,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || !onFloatingCameraChange) {
      return;
    }
    const point = pointerToCanvas(event);
    onFloatingCameraChange(
      applyFloatingWebcamGesture({
        kind: gesture.kind,
        start: gesture.start,
        startPoint: gesture.startPoint,
        point,
        canvas: plan.canvas,
      }),
    );
  };

  const endGesture = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!gestureRef.current) {
      return;
    }
    gestureRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  return (
    <canvas
      ref={canvasRef}
      className="composition-canvas"
      data-testid="editor-vertical-preview"
      data-layout={plan.layout}
      data-webcam={plan.webcam ? "extracted" : "none"}
      data-mask={plan.webcam?.mask ?? "none"}
      data-preview-kind={plan.previewKind}
      data-interactive-floating={canInteract ? "true" : "false"}
      aria-label="Vertical composition preview"
      style={canInteract ? { cursor: "grab", touchAction: "none" } : undefined}
      onPointerDown={canInteract ? onPointerDown : undefined}
      onPointerMove={canInteract ? onPointerMove : undefined}
      onPointerUp={canInteract ? endGesture : undefined}
      onPointerCancel={canInteract ? endGesture : undefined}
    />
  );
}

function drawFloatingHandles(
  ctx: CanvasRenderingContext2D,
  dest: { x: number; y: number; width: number; height: number },
): void {
  const cx = dest.x + dest.width / 2;
  const cy = dest.y + dest.height / 2;
  const radius = Math.min(dest.width, dest.height) / 2;
  ctx.save();
  ctx.strokeStyle = "rgba(127, 208, 200, 0.9)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "rgba(127, 208, 200, 0.95)";
  ctx.beginPath();
  ctx.arc(cx + radius * 0.72, cy + radius * 0.72, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
