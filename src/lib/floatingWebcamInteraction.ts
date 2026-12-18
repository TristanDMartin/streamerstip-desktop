import { VERTICAL_PREVIEW_CANVAS, type PixelRect } from "./lightweightComposition";

export type FloatingCameraControls = {
  cameraSize: number;
  cameraX: number;
  cameraY: number;
};

export type FloatingCorner = "nw" | "ne" | "sw" | "se";

export type FloatingHitKind =
  | "move"
  | "resize"
  | FloatingCorner
  | "select"
  | null;

export type SnapGuide = {
  axis: "x" | "y";
  position: number;
  kind: "center" | "edge" | "safe";
};

export type FloatingGestureResult = {
  controls: FloatingCameraControls;
  guides: SnapGuide[];
};

/** Platform UI safe inset used by Shorts/Reels/TikTok-style overlays. */
export const PLATFORM_SAFE_ZONE = {
  top: 0.12,
  right: 0.06,
  bottom: 0.18,
  left: 0.06,
} as const;

const MIN_SIZE = 15;
const MAX_SIZE = 55;
const CORNER_HANDLE_PX = 28;
const SNAP_THRESHOLD_PX = 14;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function floatingPipRect(
  controls: FloatingCameraControls,
  canvas: { width: number; height: number } = VERTICAL_PREVIEW_CANVAS,
): PixelRect {
  const size =
    Math.floor(
      (canvas.width *
        (Math.max(MIN_SIZE, Math.min(MAX_SIZE, controls.cameraSize)) / 100)) /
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
  const evenSize = Math.floor((canvas.width * (cameraSize / 100)) / 2) * 2;
  const maxX = Math.max(1, canvas.width - evenSize);
  const maxY = Math.max(1, canvas.height - evenSize);
  return {
    cameraSize: Math.round(cameraSize),
    cameraX: Math.round(clamp((rect.x / maxX) * 100, 0, 100)),
    cameraY: Math.round(clamp((rect.y / maxY) * 100, 0, 100)),
  };
}

export function platformSafeZoneRect(
  canvas: { width: number; height: number } = VERTICAL_PREVIEW_CANVAS,
): PixelRect {
  const x = canvas.width * PLATFORM_SAFE_ZONE.left;
  const y = canvas.height * PLATFORM_SAFE_ZONE.top;
  const width =
    canvas.width * (1 - PLATFORM_SAFE_ZONE.left - PLATFORM_SAFE_ZONE.right);
  const height =
    canvas.height * (1 - PLATFORM_SAFE_ZONE.top - PLATFORM_SAFE_ZONE.bottom);
  return { x, y, width, height };
}

export function cornerHandleCenters(rect: PixelRect): Record<FloatingCorner, { x: number; y: number }> {
  return {
    nw: { x: rect.x, y: rect.y },
    ne: { x: rect.x + rect.width, y: rect.y },
    sw: { x: rect.x, y: rect.y + rect.height },
    se: { x: rect.x + rect.width, y: rect.y + rect.height },
  };
}

function hitCorner(
  point: { x: number; y: number },
  rect: PixelRect,
): FloatingCorner | null {
  const handles = cornerHandleCenters(rect);
  let best: FloatingCorner | null = null;
  let bestDistance = CORNER_HANDLE_PX;
  for (const corner of Object.keys(handles) as FloatingCorner[]) {
    const handle = handles[corner];
    const distance = Math.hypot(point.x - handle.x, point.y - handle.y);
    if (distance <= bestDistance) {
      best = corner;
      bestDistance = distance;
    }
  }
  return best;
}

export function hitTestFloatingWebcam(
  point: { x: number; y: number },
  rect: PixelRect,
  selected = true,
): FloatingHitKind {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const radius = Math.min(rect.width, rect.height) / 2;
  const distance = Math.hypot(point.x - cx, point.y - cy);
  if (selected) {
    const corner = hitCorner(point, rect);
    if (corner) {
      return corner;
    }
  }
  if (distance > radius + 8) {
    return null;
  }
  if (!selected) {
    return "select";
  }
  return "move";
}

type SnapTarget = {
  position: number;
  guide: number;
  kind: SnapGuide["kind"];
};

function buildSnapTargets(
  canvas: { width: number; height: number },
  size: number,
): { x: SnapTarget[]; y: SnapTarget[] } {
  const safe = platformSafeZoneRect(canvas);
  return {
    x: [
      { position: (canvas.width - size) / 2, guide: canvas.width / 2, kind: "center" },
      { position: 0, guide: 0, kind: "edge" },
      { position: canvas.width - size, guide: canvas.width, kind: "edge" },
      { position: safe.x, guide: safe.x, kind: "safe" },
      { position: safe.x + safe.width - size, guide: safe.x + safe.width, kind: "safe" },
    ],
    y: [
      { position: (canvas.height - size) / 2, guide: canvas.height / 2, kind: "center" },
      { position: 0, guide: 0, kind: "edge" },
      { position: canvas.height - size, guide: canvas.height, kind: "edge" },
      { position: safe.y, guide: safe.y, kind: "safe" },
      { position: safe.y + safe.height - size, guide: safe.y + safe.height, kind: "safe" },
    ],
  };
}

function snapAxis(
  value: number,
  targets: SnapTarget[],
  axis: "x" | "y",
  threshold: number,
): { value: number; guide: SnapGuide | null } {
  let best: SnapTarget | null = null;
  let bestDelta = threshold;
  for (const target of targets) {
    const delta = Math.abs(value - target.position);
    if (delta <= bestDelta) {
      best = target;
      bestDelta = delta;
    }
  }
  if (!best) {
    return { value, guide: null };
  }
  return {
    value: best.position,
    guide: { axis, position: best.guide, kind: best.kind },
  };
}

function snapRect(
  rect: PixelRect,
  canvas: { width: number; height: number },
  snapEnabled: boolean,
): { rect: PixelRect; guides: SnapGuide[] } {
  if (!snapEnabled) {
    return { rect, guides: [] };
  }
  const targets = buildSnapTargets(canvas, rect.width);
  const snappedX = snapAxis(rect.x, targets.x, "x", SNAP_THRESHOLD_PX);
  const snappedY = snapAxis(rect.y, targets.y, "y", SNAP_THRESHOLD_PX);
  const guides: SnapGuide[] = [];
  if (snappedX.guide) {
    guides.push(snappedX.guide);
  }
  if (snappedY.guide) {
    guides.push(snappedY.guide);
  }
  return {
    rect: {
      ...rect,
      x: snappedX.value,
      y: snappedY.value,
    },
    guides,
  };
}

function isCorner(kind: Exclude<FloatingHitKind, null>): kind is FloatingCorner {
  return kind === "nw" || kind === "ne" || kind === "sw" || kind === "se";
}

/** Corner resize keeps a square (aspect lock) anchored on the opposite corner. */
export function resizePipFromCorner(args: {
  corner: FloatingCorner;
  start: PixelRect;
  point: { x: number; y: number };
  canvas: { width: number; height: number };
}): PixelRect {
  const { corner, start, point, canvas } = args;
  const anchors: Record<FloatingCorner, { x: number; y: number }> = {
    nw: { x: start.x + start.width, y: start.y + start.height },
    ne: { x: start.x, y: start.y + start.height },
    sw: { x: start.x + start.width, y: start.y },
    se: { x: start.x, y: start.y },
  };
  const anchor = anchors[corner];
  const raw = Math.max(
    Math.abs(point.x - anchor.x),
    Math.abs(point.y - anchor.y),
  );
  const minPx = (canvas.width * MIN_SIZE) / 100;
  const maxPx = (canvas.width * MAX_SIZE) / 100;
  const size = clamp(raw, minPx, Math.min(maxPx, canvas.width, canvas.height));
  const even = Math.floor(size / 2) * 2;
  let x = corner === "ne" || corner === "se" ? anchor.x : anchor.x - even;
  let y = corner === "sw" || corner === "se" ? anchor.y : anchor.y - even;
  x = clamp(x, 0, canvas.width - even);
  y = clamp(y, 0, canvas.height - even);
  return { x, y, width: even, height: even };
}

export function applyFloatingWebcamGesture(args: {
  kind: Exclude<FloatingHitKind, null>;
  start: FloatingCameraControls;
  startPoint: { x: number; y: number };
  point: { x: number; y: number };
  canvas?: { width: number; height: number };
  snap?: boolean;
}): FloatingGestureResult {
  const canvas = args.canvas ?? VERTICAL_PREVIEW_CANVAS;
  const startRect = floatingPipRect(args.start, canvas);
  if (args.kind === "select") {
    return { controls: args.start, guides: [] };
  }
  if (args.kind === "move") {
    const moved = {
      x: startRect.x + (args.point.x - args.startPoint.x),
      y: startRect.y + (args.point.y - args.startPoint.y),
      width: startRect.width,
      height: startRect.height,
    };
    const snapped = snapRect(moved, canvas, args.snap !== false);
    return {
      controls: cameraControlsFromPip(snapped.rect, canvas),
      guides: snapped.guides,
    };
  }
  if (isCorner(args.kind)) {
    const resized = resizePipFromCorner({
      corner: args.kind,
      start: startRect,
      point: args.point,
      canvas,
    });
    const snapped = snapRect(resized, canvas, args.snap !== false);
    return {
      controls: cameraControlsFromPip(snapped.rect, canvas),
      guides: snapped.guides,
    };
  }
  const cx = startRect.x + startRect.width / 2;
  const cy = startRect.y + startRect.height / 2;
  const startRadius = Math.hypot(args.startPoint.x - cx, args.startPoint.y - cy);
  const nextRadius = Math.hypot(args.point.x - cx, args.point.y - cy);
  const scale = startRadius > 1 ? nextRadius / startRadius : 1;
  const nextSize = startRect.width * scale;
  const next = {
    x: cx - nextSize / 2,
    y: cy - nextSize / 2,
    width: nextSize,
    height: nextSize,
  };
  const snapped = snapRect(next, canvas, args.snap !== false);
  return {
    controls: cameraControlsFromPip(snapped.rect, canvas),
    guides: snapped.guides,
  };
}
