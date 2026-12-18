import type {
  WebcamCorner,
  WebcamGeometry,
  WebcamShape,
} from "../types";

export const GENERIC_TOP_RIGHT_CROP = "70,5,28,32";
export const GENERIC_GAMEPLAY_LEAVE_CAM = "0,0,100,70";
export const WEBCAM_MISSING_PROMPT =
  "Webcam geometry is missing. Choose Gameplay Only, or set a manual crop. Studio will not guess a top-right box.";

export type { WebcamGeometry, WebcamShape, WebcamCorner };

export interface PercentRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function parsePercentRect(value: string): PercentRect | null {
  const parts = value.split(",").map((part) => Number(part.trim()));
  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) {
    return null;
  }
  const [x, y, width, height] = parts;
  if (width <= 0 || height <= 0 || x < 0 || y < 0 || x + width > 100.5 || y + height > 100.5) {
    return null;
  }
  return { x: x / 100, y: y / 100, width: width / 100, height: height / 100 };
}

export function formatPercentRect(rect: PercentRect): string {
  return [rect.x, rect.y, rect.width, rect.height]
    .map((value) => Number((value * 100).toFixed(4)))
    .join(",");
}

export function normalizePercentCrop(value: string): string | null {
  const rect = parsePercentRect(value);
  return rect ? formatPercentRect(rect) : null;
}

export function isGenericTopRightFallback(value: string): boolean {
  const normalized = normalizePercentCrop(value);
  if (!normalized) {
    return value.trim() === GENERIC_TOP_RIGHT_CROP;
  }
  const rect = parsePercentRect(normalized);
  if (!rect) {
    return false;
  }
  const generic = parsePercentRect(GENERIC_TOP_RIGHT_CROP);
  if (!generic) {
    return false;
  }
  return (
    Math.abs(rect.x - generic.x) < 0.005 &&
    Math.abs(rect.y - generic.y) < 0.005 &&
    Math.abs(rect.width - generic.width) < 0.005 &&
    Math.abs(rect.height - generic.height) < 0.005
  );
}

export function classifyWebcamCorner(rect: PercentRect): WebcamCorner {
  const midX = rect.x + rect.width / 2;
  const midY = rect.y + rect.height / 2;
  if (midX >= 0.5 && midY < 0.5) {
    return "top-right";
  }
  if (midX < 0.5 && midY < 0.5) {
    return "top-left";
  }
  if (midX >= 0.5 && midY >= 0.5) {
    return "bottom-right";
  }
  if (midX < 0.5 && midY >= 0.5) {
    return "bottom-left";
  }
  return "unknown";
}

export function inferWebcamShape(
  rect: PercentRect,
  explicit?: WebcamShape | "rectangular" | "circular",
): WebcamShape {
  if (explicit === "circular" || explicit === "rectangular" || explicit === "none") {
    return explicit;
  }
  const aspect = rect.width / Math.max(rect.height, 0.001);
  const nearSquare = aspect >= 0.7 && aspect <= 1.4;
  const corner = classifyWebcamCorner(rect);
  if (nearSquare && corner !== "unknown") {
    return "circular";
  }
  return "rectangular";
}

export function gameplayComplement(facecam: PercentRect): string {
  if (facecam.x >= 0.5) {
    return formatPercentRect({
      x: 0,
      y: 0,
      width: facecam.x,
      height: 1,
    });
  }
  const x = facecam.x + facecam.width;
  return formatPercentRect({
    x,
    y: 0,
    width: Math.max(0, 1 - x),
    height: 1,
  });
}

export function validStoredCrop(value: string | null | undefined): string | null {
  if (!value?.trim()) {
    return null;
  }
  if (isGenericTopRightFallback(value)) {
    return null;
  }
  return normalizePercentCrop(value);
}

export function isReliableWebcamConfidence(
  confidence: string | null | undefined,
): boolean {
  return confidence === "high" || confidence === "medium";
}

export function reliableWebcamCrop(input: {
  crop?: string | null;
  geometry?: Pick<WebcamGeometry, "crop" | "confidence" | "source"> | null;
}): string | null {
  const typedCrop = validStoredCrop(input.crop ?? "");
  const geometry = input.geometry ?? null;
  const storedCrop = validStoredCrop(geometry?.crop ?? "");
  if (typedCrop && typedCrop !== storedCrop) {
    return typedCrop;
  }
  const crop = typedCrop || storedCrop;
  if (!crop) {
    return null;
  }
  if (!geometry) {
    return crop;
  }
  if (geometry.source === "manual") {
    return crop;
  }
  return isReliableWebcamConfidence(geometry.confidence) ? crop : null;
}

export function resolveWebcamGeometry(input: {
  stored?: WebcamGeometry | null;
  detectedCrop?: string | null;
  manualCrop?: string | null;
  cameraShape?: WebcamShape | "rectangular" | "circular";
}): WebcamGeometry | null {
  const manual = validStoredCrop(input.manualCrop ?? "");
  if (manual) {
    const rect = parsePercentRect(manual);
    if (!rect) {
      return null;
    }
    return {
      crop: manual,
      shape: inferWebcamShape(rect, input.cameraShape),
      corner: classifyWebcamCorner(rect),
      confidence: "high",
      source: "manual",
    };
  }
  const storedCrop = validStoredCrop(input.stored?.crop ?? "");
  if (storedCrop && input.stored) {
    const rect = parsePercentRect(storedCrop);
    if (!rect) {
      return null;
    }
    return {
      ...input.stored,
      crop: storedCrop,
      shape: inferWebcamShape(rect, input.stored.shape ?? input.cameraShape),
      corner: classifyWebcamCorner(rect),
      confidence: input.stored.confidence === "none" ? "high" : input.stored.confidence,
      source: "stored",
    };
  }
  const detected = validStoredCrop(input.detectedCrop ?? "");
  if (detected) {
    const rect = parsePercentRect(detected);
    if (!rect) {
      return null;
    }
    return {
      crop: detected,
      shape: inferWebcamShape(rect, input.cameraShape),
      corner: classifyWebcamCorner(rect),
      confidence: "medium",
      source: "detected",
    };
  }
  return null;
}
