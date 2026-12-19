import type { ExportCompositionSpec } from "./exportCompositionSpec";

export const LIGHTWEIGHT_COMPOSITION_MODE =
  "canvas-from-decoded-source" as const;
export const VERTICAL_PREVIEW_CANVAS = { width: 1080, height: 1920 } as const;
export const DEFAULT_SOURCE_PIXELS = { width: 1920, height: 1080 } as const;

export type NormRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type PixelRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type WebcamPreviewEvidence =
  | {
      kind: "css-circle-outline";
      hasExtractedPixels: false;
      borderRadius?: string;
    }
  | {
      kind: "canvas-extract";
      hasExtractedPixels: true;
      mask: "circular" | "rectangular";
      transparentExterior: boolean;
      pipInsideCanvas: boolean;
    };

export type LightweightWebcamLayer = {
  extractsSourcePixels: true;
  source: NormRect;
  dest: PixelRect;
  mask: "circular" | "rectangular";
  transparentExterior: true;
};

export type LightweightCompositionPlan = {
  mode: typeof LIGHTWEIGHT_COMPOSITION_MODE;
  encodes: false;
  previewKind: "canvas-extract";
  layout: string;
  canvas: { width: number; height: number };
  gameplay: { source: NormRect; dest: PixelRect };
  webcam: LightweightWebcamLayer | null;
};

const FULL_FRAME: NormRect = { x: 0, y: 0, width: 1, height: 1 };

export function isAuthoritativeWebcamPreview(
  evidence: WebcamPreviewEvidence,
): boolean {
  return (
    evidence.kind === "canvas-extract" &&
    evidence.hasExtractedPixels &&
    evidence.transparentExterior &&
    evidence.pipInsideCanvas
  );
}

export function cssCircleOutlineCountsAsWebcam(): false {
  return false;
}

export function isRectInsideCanvas(
  rect: PixelRect,
  canvas: { width: number; height: number },
): boolean {
  return (
    rect.x >= -0.5 &&
    rect.y >= -0.5 &&
    rect.x + rect.width <= canvas.width + 0.5 &&
    rect.y + rect.height <= canvas.height + 0.5
  );
}

export function squareExpandContain(
  rect: NormRect,
  sourceWidth = DEFAULT_SOURCE_PIXELS.width,
  sourceHeight = DEFAULT_SOURCE_PIXELS.height,
): NormRect {
  const pixelWidth = rect.width * sourceWidth;
  const pixelHeight = rect.height * sourceHeight;
  const side = Math.max(pixelWidth, pixelHeight);
  const width = Math.min(1, side / sourceWidth);
  const height = Math.min(1, side / sourceHeight);
  const x = clamp(rect.x + (rect.width - width) / 2, 0, 1 - width);
  const y = clamp(rect.y + (rect.height - height) / 2, 0, 1 - height);
  return { x, y, width, height };
}

export function coverSampleRect(
  source: PixelRect,
  dest: PixelRect,
): PixelRect {
  const destAspect = dest.width / Math.max(dest.height, 1);
  const sourceAspect = source.width / Math.max(source.height, 1);
  if (sourceAspect > destAspect) {
    const width = source.height * destAspect;
    return {
      x: source.x + (source.width - width) / 2,
      y: source.y,
      width,
      height: source.height,
    };
  }
  const height = source.width / destAspect;
  return {
    x: source.x,
    y: source.y + (source.height - height) / 2,
    width: source.width,
    height,
  };
}

export function planLightweightComposition(
  spec: ExportCompositionSpec,
  canvas: { width: number; height: number } = VERTICAL_PREVIEW_CANVAS,
): LightweightCompositionPlan {
  const layout = spec.layout;
  const gameplaySource = spec.gameplayCrop ?? FULL_FRAME;
  if (layout === "balanced") {
    return balancedPlan(spec, canvas, gameplaySource);
  }
  if (layout === "gameplay") {
    return {
      mode: LIGHTWEIGHT_COMPOSITION_MODE,
      encodes: false,
      previewKind: "canvas-extract",
      layout,
      canvas: { ...canvas },
      gameplay: {
        source: gameplaySource,
        dest: { x: 0, y: 0, width: canvas.width, height: canvas.height },
      },
      webcam: null,
    };
  }
  return floatingPlan(spec, canvas, gameplaySource);
}

export function webcamEvidenceFromPlan(
  plan: LightweightCompositionPlan,
): WebcamPreviewEvidence {
  if (!plan.webcam) {
    return { kind: "css-circle-outline", hasExtractedPixels: false };
  }
  return {
    kind: "canvas-extract",
    hasExtractedPixels: true,
    mask: plan.webcam.mask,
    transparentExterior: plan.webcam.transparentExterior,
    pipInsideCanvas: isRectInsideCanvas(plan.webcam.dest, plan.canvas),
  };
}

export function paintContainedSourceFrame(
  ctx: CanvasRenderingContext2D,
  video: CanvasImageSource & { videoWidth?: number; videoHeight?: number },
  canvas: { width: number; height: number },
): void {
  const videoWidth = video.videoWidth ?? 0;
  const videoHeight = video.videoHeight ?? 0;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (videoWidth < 2 || videoHeight < 2) {
    return;
  }
  const scale = Math.min(canvas.width / videoWidth, canvas.height / videoHeight);
  const width = videoWidth * scale;
  const height = videoHeight * scale;
  ctx.drawImage(
    video,
    (canvas.width - width) / 2,
    (canvas.height - height) / 2,
    width,
    height,
  );
}

export function paintLightweightComposition(
  ctx: CanvasRenderingContext2D,
  video: CanvasImageSource & { videoWidth?: number; videoHeight?: number },
  plan: LightweightCompositionPlan,
): void {
  const videoWidth = video.videoWidth ?? 0;
  const videoHeight = video.videoHeight ?? 0;
  ctx.clearRect(0, 0, plan.canvas.width, plan.canvas.height);
  if (videoWidth < 2 || videoHeight < 2) {
    return;
  }
  drawCoverLayer(ctx, video, plan.gameplay.source, plan.gameplay.dest, {
    width: videoWidth,
    height: videoHeight,
  });
  if (!plan.webcam) {
    return;
  }
  drawWebcamExtract(ctx, video, plan.webcam, {
    width: videoWidth,
    height: videoHeight,
  });
}

function floatingPlan(
  spec: ExportCompositionSpec,
  canvas: { width: number; height: number },
  gameplaySource: NormRect,
): LightweightCompositionPlan {
  const dest = {
    x: 0,
    y: 0,
    width: canvas.width,
    height: canvas.height,
  };
  return {
    mode: LIGHTWEIGHT_COMPOSITION_MODE,
    encodes: false,
    previewKind: "canvas-extract",
    layout: spec.layout,
    canvas: { ...canvas },
    gameplay: { source: gameplaySource, dest },
    webcam: webcamLayer(spec, canvas, "floating"),
  };
}

function balancedPlan(
  spec: ExportCompositionSpec,
  canvas: { width: number; height: number },
  gameplaySource: NormRect,
): LightweightCompositionPlan {
  const webcamShare = spec.vertical.webcamPanelShare ?? 0.35;
  const gameplayShare = spec.vertical.gameplayPanelShare ?? 0.65;
  const webcamHeight = canvas.height * webcamShare;
  const gameplayHeight = canvas.height * gameplayShare;
  return {
    mode: LIGHTWEIGHT_COMPOSITION_MODE,
    encodes: false,
    previewKind: "canvas-extract",
    layout: "balanced",
    canvas: { ...canvas },
    gameplay: {
      source: gameplaySource,
      dest: {
        x: 0,
        y: webcamHeight,
        width: canvas.width,
        height: gameplayHeight,
      },
    },
    webcam: webcamLayer(spec, canvas, "balanced", webcamHeight),
  };
}

function webcamLayer(
  spec: ExportCompositionSpec,
  canvas: { width: number; height: number },
  layout: "floating" | "balanced",
  panelHeight = 0,
): LightweightWebcamLayer | null {
  const crop = spec.webcam?.crop;
  if (!crop || !spec.webcam?.hasFacecam) {
    return null;
  }
  const source = squareExpandContain(crop);
  const dest =
    layout === "balanced"
      ? centeredSquareInPanel(canvas.width, panelHeight)
      : clampedFloatingPip(spec, canvas);
  const mask =
    spec.maskShape === "circular" || layout === "floating"
      ? "circular"
      : "rectangular";
  return {
    extractsSourcePixels: true,
    source,
    dest,
    mask,
    transparentExterior: true,
  };
}

function clampedFloatingPip(
  spec: ExportCompositionSpec,
  canvas: { width: number; height: number },
): PixelRect {
  const size =
    Math.floor(
      (canvas.width *
        (Math.max(15, Math.min(55, spec.cameraSize ?? 31)) / 100)) /
        2,
    ) * 2;
  const x = clamp(spec.cameraX / 100, 0, 1) * (canvas.width - size);
  const y = clamp(spec.cameraY / 100, 0, 1) * (canvas.height - size);
  return { x, y, width: size, height: size };
}

function centeredSquareInPanel(
  panelWidth: number,
  panelHeight: number,
): PixelRect {
  const side = Math.min(panelWidth, panelHeight);
  return {
    x: (panelWidth - side) / 2,
    y: (panelHeight - side) / 2,
    width: side,
    height: side,
  };
}

function drawCoverLayer(
  ctx: CanvasRenderingContext2D,
  video: CanvasImageSource,
  source: NormRect,
  dest: PixelRect,
  videoSize: { width: number; height: number },
): void {
  const crop = {
    x: source.x * videoSize.width,
    y: source.y * videoSize.height,
    width: source.width * videoSize.width,
    height: source.height * videoSize.height,
  };
  const sample = coverSampleRect(crop, dest);
  ctx.drawImage(
    video,
    sample.x,
    sample.y,
    sample.width,
    sample.height,
    dest.x,
    dest.y,
    dest.width,
    dest.height,
  );
}

function drawWebcamExtract(
  ctx: CanvasRenderingContext2D,
  video: CanvasImageSource,
  webcam: LightweightWebcamLayer,
  videoSize: { width: number; height: number },
): void {
  ctx.save();
  if (webcam.mask === "circular") {
    const radius = Math.min(webcam.dest.width, webcam.dest.height) / 2;
    ctx.beginPath();
    ctx.arc(
      webcam.dest.x + webcam.dest.width / 2,
      webcam.dest.y + webcam.dest.height / 2,
      radius,
      0,
      Math.PI * 2,
    );
    ctx.closePath();
    ctx.clip();
  }
  ctx.drawImage(
    video,
    webcam.source.x * videoSize.width,
    webcam.source.y * videoSize.height,
    webcam.source.width * videoSize.width,
    webcam.source.height * videoSize.height,
    webcam.dest.x,
    webcam.dest.y,
    webcam.dest.width,
    webcam.dest.height,
  );
  ctx.restore();
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
