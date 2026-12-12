import type { AssemblyLayout } from "../types";
import { layoutNeedsFacecam } from "./studioLayout";

export type WebcamPlacement = "automatic" | "top" | "bottom";
export type CameraShape = "rectangular" | "circular";
export type PlacementMode = "automatic" | "manual";

/** Matches engine `directorCompositionContract.ts` (PR 107); desktop must not fork fields. */
export const COMPOSITION_CONTRACT_VERSION = "directorCompositionContract.v1" as const;

export interface RatioRect {
  x: number;
  y: number;
  width: number;
  height: number;
  unit: "ratio";
}

export interface VerticalPanelShare {
  webcam: number;
  gameplay: number;
}

export interface ExportCompositionSpec {
  contractVersion: typeof COMPOSITION_CONTRACT_VERSION;
  evidenceOrigin: "creator";
  desktopLayout: string;
  layout: string;
  placementMode: PlacementMode;
  webcamPlacement: WebcamPlacement;
  cameraShape: CameraShape;
  maskShape: CameraShape;
  facecam: string;
  gameplay: string;
  cameraSize: number;
  cameraX: number;
  cameraY: number;
  region: string;
  safeFallback: boolean;
  horizontal: { layout: "full" };
  vertical?: {
    layout: string;
    webcamPanelShare: number;
    gameplayPanelShare: number;
  };
  /** Normalized crop when facecam is percent rect `x,y,w,h`. */
  webcam?: {
    hasFacecam: boolean;
    confidence: "high" | "medium" | "none";
    regionArg: string;
    maskShape: CameraShape;
    crop?: { x: number; y: number; width: number; height: number };
    cropRatio?: RatioRect;
    corner?: string;
  };
  gameplayCrop?: { x: number; y: number; width: number; height: number };
}

const AUTOMATIC_FACE = "70,5,28,32";
const AUTOMATIC_GAMEPLAY = "0,0,100,65";

/** Canvas height shares for vertical layouts (Balanced ≈ 35% / 65%). */
export function verticalPanelShare(layout: AssemblyLayout["layout"]): VerticalPanelShare | null {
  switch (layout) {
    case "balanced":
      return { webcam: 0.35, gameplay: 0.65 };
    case "gaming":
      return { webcam: 0.45, gameplay: 0.55 };
    case "gameplay-heavy":
      return { webcam: 0.2, gameplay: 0.8 };
    case "floating":
      return { webcam: 0.22, gameplay: 0.78 };
    case "gameplay":
      return { webcam: 0, gameplay: 1 };
    case "blurred":
    case "full":
      return null;
    default:
      return null;
  }
}

function parsePercentRect(value: string): { x: number; y: number; width: number; height: number } | null {
  const parts = value.split(",").map((part) => Number(part.trim()));
  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) {
    return null;
  }
  return {
    x: parts[0] / 100,
    y: parts[1] / 100,
    width: parts[2] / 100,
    height: parts[3] / 100,
  };
}

function toDirectorLayout(layout: AssemblyLayout["layout"]): string {
  switch (layout) {
    case "gaming":
      return "reaction";
    case "gameplay-heavy":
      return "gameplay";
    case "balanced":
      return "balanced";
    case "floating":
      return "floating";
    case "gameplay":
      return "gameplay";
    case "blurred":
      return "blurred";
    default:
      return "full";
  }
}

function resolvedFacecam(layout: AssemblyLayout): string {
  if (layout.placementMode === "manual" && layout.facecam.trim()) {
    return layout.facecam.trim();
  }
  if (layoutNeedsFacecam(layout.layout) && layout.facecam.trim()) {
    return layout.facecam.trim();
  }
  if (layoutNeedsFacecam(layout.layout)) {
    return AUTOMATIC_FACE;
  }
  return "";
}

function resolvedGameplay(layout: AssemblyLayout): string {
  if (layout.placementMode === "manual" && layout.gameplay.trim()) {
    return layout.gameplay.trim();
  }
  if (layout.gameplay.trim()) {
    return layout.gameplay.trim();
  }
  if (layoutNeedsFacecam(layout.layout)) {
    return AUTOMATIC_GAMEPLAY;
  }
  return layout.layout === "gameplay" ? "0,0,100,100" : "";
}

function toRatioRect(crop: { x: number; y: number; width: number; height: number }): RatioRect {
  return { ...crop, unit: "ratio" };
}

function regionArgFromPercent(facecam: string): string {
  const trimmed = facecam.trim();
  if (!trimmed) {
    return "-";
  }
  return trimmed;
}

function resolveWebcamPlacement(layout: AssemblyLayout): WebcamPlacement {
  if (layout.placementMode === "automatic") {
    return "automatic";
  }
  return layout.webcamPlacement;
}

/** One composition spec for Director / engine — not preview-only. */
export function buildExportCompositionSpec(layout: AssemblyLayout): ExportCompositionSpec {
  const facecam = resolvedFacecam(layout);
  const gameplay = resolvedGameplay(layout);
  const webcamCrop = parsePercentRect(facecam);
  const gameplayCrop = parsePercentRect(gameplay);
  const hasFacecam = Boolean(webcamCrop) && layoutNeedsFacecam(layout.layout);
  const directorLayout = toDirectorLayout(layout.layout);
  const panelShare = verticalPanelShare(layout.layout);
  const regionArg = hasFacecam ? regionArgFromPercent(facecam) : "-";
  return {
    contractVersion: COMPOSITION_CONTRACT_VERSION,
    evidenceOrigin: "creator",
    desktopLayout: directorLayout,
    layout: directorLayout,
    placementMode: layout.placementMode,
    webcamPlacement: resolveWebcamPlacement(layout),
    cameraShape: layout.cameraShape,
    maskShape: layout.cameraShape,
    facecam,
    gameplay,
    cameraSize: layout.cameraSize,
    cameraX: layout.cameraX,
    cameraY: layout.cameraY,
    region: regionArg,
    safeFallback: layout.layout === "blurred" || layout.layout === "full" || !hasFacecam,
    horizontal: { layout: "full" },
    vertical: panelShare
      ? {
          layout: directorLayout,
          webcamPanelShare: panelShare.webcam,
          gameplayPanelShare: panelShare.gameplay,
        }
      : undefined,
    webcam: {
      hasFacecam,
      confidence: hasFacecam ? "high" : "none",
      regionArg,
      maskShape: layout.cameraShape,
      crop: webcamCrop ?? undefined,
      cropRatio: webcamCrop ? toRatioRect(webcamCrop) : undefined,
      corner: webcamCrop && webcamCrop.x >= 0.5 ? "top-right" : "top-left",
    },
    gameplayCrop: gameplayCrop ?? undefined,
  };
}

export function defaultAssemblyLayout(overrides?: Partial<AssemblyLayout>): AssemblyLayout {
  return {
    layout: "full",
    facecam: "",
    gameplay: "",
    cameraSize: 31,
    cameraX: 92,
    cameraY: 8,
    captionFont: "Arial",
    captionColor: "#ffffff",
    captionPosition: "bottom",
    captionOutline: 3,
    captionShadow: 0,
    audioGain: 100,
    audioMuted: false,
    fadeInMs: 0,
    fadeOutMs: 0,
    audioTrack: 0,
    placementMode: "automatic",
    webcamPlacement: "automatic",
    cameraShape: "rectangular",
    ...overrides,
  };
}

export function resetAssemblyToAutomatic(layout: AssemblyLayout): AssemblyLayout {
  return {
    ...layout,
    placementMode: "automatic",
    webcamPlacement: "automatic",
    facecam: "",
    gameplay: "",
  };
}