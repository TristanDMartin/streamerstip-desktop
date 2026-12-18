import { VERTICAL_PREVIEW_CANVAS, type PixelRect } from "./lightweightComposition";

export type FloatingCameraControls = {
  cameraSize: number;
  cameraX: number;
  cameraY: number;
};

export type FloatingHitKind = "move" | "resize" | null;

const MIN_SIZE = 15;
const MAX_SIZE = 55;
const RESIZE_HANDLE_RATIO = 0.18;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function floatingPipRect(
  controls: FloatingCameraControls,
  canvas: { width: number; height: number } = VERTICAL_PREVIEW_CANVAS,
): PixelRect {
  const size = Math.floor(
    (canvas.width * (Math.max(MIN_SIZE, Math.min(MAX_SIZE, controls.cameraSize)) / 100)) /
      2,
  ) * 2;
  const x = clamp(controls.cameraX / 100, 0, 1) * (canvas.width - size);
  const y = clamp(controls.cameraY / 100, 0, 1) * (canvas.height - size);
  return { x, y, width: size, height: size };
}

export function cameraControlsFromPip(
  rect: PixelRect,
  canvas: { width: number; height: number } = VERTICAL_PREVIEW_CANVAS,
): FloatingCameraControls {
  const size = Math.max(2, Math.min(rect.width, rect.height));
  const cameraSize = clamp((size / canvas.width) * 100, MIN_SIZE, MAX_SIZE);
  const evenSize =
    Math.floor((canvas.width * (cameraSize / 100)) / 2) * 2;
  const maxX = Math.max(1, canvas.width - evenSize);
  const maxY = Math.max(1, canvas.height - evenSize);
  return {
    cameraSize: Math.round(cameraSize),
    cameraX: Math.round(clamp((rect.x / maxX) * 100, 0, 100)),
    cameraY: Math.round(clamp((rect.y / maxY) * 100, 0, 100)),
  };
}

export function hitTestFloatingWebcam(
  point: { x: number; y: number },
  rect: PixelRect,
): FloatingHitKind {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const radius = Math.min(rect.width, rect.height) / 2;
  const dx = point.x - cx;
  const dy = point.y - cy;
  const distance = Math.hypot(dx, dy);
  if (distance > radius + 8) {
    return null;
  }
  const handle = radius * RESIZE_HANDLE_RATIO;
  if (distance >= radius - handle) {
    return "resize";
  }
  return "move";
}

export function applyFloatingWebcamGesture(args: {
  kind: Exclude<FloatingHitKind, null>;
  start: FloatingCameraControls;
  startPoint: { x: number; y: number };
  point: { x: number; y: number };
  canvas?: { width: number; height: number };
}): FloatingCameraControls {
  const canvas = args.canvas ?? VERTICAL_PREVIEW_CANVAS;
  const startRect = floatingPipRect(args.start, canvas);
  if (args.kind === "move") {
    const next = {
      x: startRect.x + (args.point.x - args.startPoint.x),
      y: startRect.y + (args.point.y - args.startPoint.y),
      width: startRect.width,
      height: startRect.height,
    };
    return cameraControlsFromPip(next, canvas);
  }
  const cx = startRect.x + startRect.width / 2;
  const cy = startRect.y + startRect.height / 2;
  const startRadius = Math.hypot(
    args.startPoint.x - cx,
    args.startPoint.y - cy,
  );
  const nextRadius = Math.hypot(args.point.x - cx, args.point.y - cy);
  const scale = startRadius > 1 ? nextRadius / startRadius : 1;
  const nextSize = startRect.width * scale;
  const next = {
    x: cx - nextSize / 2,
    y: cy - nextSize / 2,
    width: nextSize,
    height: nextSize,
  };
  return cameraControlsFromPip(next, canvas);
}
