import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

import type { ExportCompositionSpec } from "../lib/exportCompositionSpec";
import {
  applyFloatingWebcamGesture,
  cornerHandleCenters,
  floatingPipRect,
  hitTestFloatingWebcam,
  platformSafeZoneRect,
  type FloatingCameraControls,
  type FloatingHitKind,
  type SnapGuide,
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
  const [selected, setSelected] = useState(false);
  const [guides, setGuides] = useState<SnapGuide[]>([]);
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
    if (plan.layout !== "floating" || !interactiveFloating) {
      setSelected(false);
      setGuides([]);
    }
  }, [plan.layout, interactiveFloating]);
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
        const livePlan =
          video.videoWidth >= 2 && video.videoHeight >= 2
            ? planLightweightComposition(spec, plan.canvas, {
                width: video.videoWidth,
                height: video.videoHeight,
              })
            : plan;
        paintLightweightComposition(ctx, video, livePlan);
        if (interactiveFloating && plan.layout === "floating" && plan.webcam) {
          drawPlatformSafeZone(ctx, plan.canvas);
          drawFloatingHandles(ctx, plan.webcam.dest, selected);
          drawSnapGuides(ctx, plan.canvas, guides);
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
  }, [plan, sourceRef, interactiveFloating, selected, guides]);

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
    const rect = floatingPipRect(
      {
        cameraSize: spec.cameraSize,
        cameraX: spec.cameraX,
        cameraY: spec.cameraY,
      },
      plan.canvas,
    );
    const kind = hitTestFloatingWebcam(point, rect, selected);
    if (!kind) {
      setSelected(false);
      setGuides([]);
      return;
    }
    if (kind === "select") {
      setSelected(true);
      setGuides([]);
      return;
    }
    setSelected(true);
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
    const result = applyFloatingWebcamGesture({
      kind: gesture.kind,
      start: gesture.start,
      startPoint: gesture.startPoint,
      point,
      canvas: plan.canvas,
      snap: true,
    });
    setGuides(result.guides);
    onFloatingCameraChange(result.controls);
  };

  const endGesture = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!gestureRef.current) {
      return;
    }
    gestureRef.current = null;
    setGuides([]);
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
      data-webcam-selected={selected ? "true" : "false"}
      aria-label="Vertical composition preview"
      style={canInteract ? { cursor: selected ? "grab" : "pointer", touchAction: "none" } : undefined}
      onPointerDown={canInteract ? onPointerDown : undefined}
      onPointerMove={canInteract ? onPointerMove : undefined}
      onPointerUp={canInteract ? endGesture : undefined}
      onPointerCancel={canInteract ? endGesture : undefined}
    />
  );
}

function drawPlatformSafeZone(
  ctx: CanvasRenderingContext2D,
  canvas: { width: number; height: number },
): void {
  const safe = platformSafeZoneRect(canvas);
  ctx.save();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
  ctx.lineWidth = 2;
  ctx.setLineDash([14, 10]);
  ctx.strokeRect(safe.x, safe.y, safe.width, safe.height);
  ctx.restore();
}

function drawFloatingHandles(
  ctx: CanvasRenderingContext2D,
  dest: { x: number; y: number; width: number; height: number },
  selected: boolean,
): void {
  const cx = dest.x + dest.width / 2;
  const cy = dest.y + dest.height / 2;
  const radius = Math.min(dest.width, dest.height) / 2;
  ctx.save();
  ctx.strokeStyle = selected
    ? "rgba(127, 208, 200, 0.95)"
    : "rgba(127, 208, 200, 0.55)";
  ctx.lineWidth = selected ? 3 : 2;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();
  if (selected) {
    const handles = cornerHandleCenters(dest);
    ctx.fillStyle = "rgba(127, 208, 200, 0.95)";
    for (const point of Object.values(handles)) {
      ctx.beginPath();
      ctx.arc(point.x, point.y, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(16, 24, 32, 0.75)";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawSnapGuides(
  ctx: CanvasRenderingContext2D,
  canvas: { width: number; height: number },
  guides: SnapGuide[],
): void {
  if (guides.length === 0) {
    return;
  }
  ctx.save();
  ctx.strokeStyle = "rgba(255, 196, 72, 0.9)";
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 6]);
  for (const guide of guides) {
    ctx.beginPath();
    if (guide.axis === "x") {
      ctx.moveTo(guide.position, 0);
      ctx.lineTo(guide.position, canvas.height);
    } else {
      ctx.moveTo(0, guide.position);
      ctx.lineTo(canvas.width, guide.position);
    }
    ctx.stroke();
  }
  ctx.restore();
}
