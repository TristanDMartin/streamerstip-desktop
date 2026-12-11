import type { AssemblyLayout } from "../types";
import { layoutNeedsFacecam } from "./studioLayout";

export type WebcamPlacement = "automatic" | "top" | "bottom";
export type CameraShape = "rectangular" | "circular";
export type PlacementMode = "automatic" | "manual";

export interface ExportCompositionSpec {
  evidenceOrigin: "creator";
  desktopLayout: string;
  layout: string;
  placementMode: PlacementMode;
  webcamPlacement: WebcamPlacement;
  cameraShape: CameraShape;
  facecam: string;
  gameplay: string;
  cameraSize: number;
  cameraX: number;
  cameraY: number;
  region: string;
  safeFallback: boolean;
  /** Normalized crop when facecam is percent rect `x,y,w,h`. */
  webcam?: {
    hasFacecam: boolean;
    confidence: "high" | "medium" | "none";
    crop?: { x: number; y: number; width: number; height: number };
    corner?: string;
  };
  gameplayCrop?: { x: number; y: number; width: number; height: number };
}

const AUTOMATIC_FACE = "70,5,28,32";
const AUTOMATIC_GAMEPLAY = "0,0,100,70";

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
  return {
    evidenceOrigin: "creator",
    desktopLayout: directorLayout,
    layout: directorLayout,
    placementMode: layout.placementMode,
    webcamPlacement: resolveWebcamPlacement(layout),
    cameraShape: layout.cameraShape,
    facecam,
    gameplay,
    cameraSize: layout.cameraSize,
    cameraX: layout.cameraX,
    cameraY: layout.cameraY,
    region: hasFacecam ? facecam : "-",
    safeFallback: layout.layout === "blurred" || layout.layout === "full" || !hasFacecam,
    webcam: {
      hasFacecam,
      confidence: hasFacecam ? "high" : "none",
      crop: webcamCrop ?? undefined,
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