import type { AssemblyLayout } from "../types";
import { layoutNeedsFacecam } from "./studioLayout";
import {
  formatPercentRect,
  isGenericTopRightFallback,
  parsePercentRect,
  validStoredCrop,
} from "./webcamGeometry";
import {
  DEFAULT_SOURCE_PIXELS,
  balancedGameplaySource,
  balancedPanelSharesForCrop,
} from "./lightweightComposition";

export const DIRECTOR_COMPOSITION_CONTRACT = "directorCompositionContract.v1";

export type WebcamPlacement = "automatic" | "top" | "bottom";
export type CameraShape = "rectangular" | "circular";
export type PlacementMode = "automatic" | "manual";

export interface ExportCompositionSpec {
  contractVersion: typeof DIRECTOR_COMPOSITION_CONTRACT;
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
  vertical: {
    layout: string;
    webcamPanelShare?: number;
    gameplayPanelShare?: number;
  };
  webcam?: {
    hasFacecam: boolean;
    confidence: "high" | "medium" | "none";
    crop?: { x: number; y: number; width: number; height: number };
    corner?: string;
    maskShape?: CameraShape;
    regionArg?: string;
    cropRatio?: { unit: "ratio"; x: number; y: number; width: number; height: number };
  };
  gameplayCrop?: { x: number; y: number; width: number; height: number };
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
  const crop = validStoredCrop(layout.facecam);
  if (!crop) {
    return "";
  }
  if (isGenericTopRightFallback(crop)) {
    return "";
  }
  if (layout.placementMode === "manual" || layoutNeedsFacecam(layout.layout)) {
    return crop;
  }
  return crop;
}

function resolvedGameplay(layout: AssemblyLayout): string {
  const stored = validStoredCrop(layout.gameplay);
  if (stored && stored !== "0,0,100,70") {
    return stored;
  }
  if (layout.layout === "balanced") {
    const facecam = parsePercentRect(resolvedFacecam(layout));
    if (facecam) {
      return formatPercentRect(balancedGameplaySource(facecam));
    }
  }
  if (layout.layout === "gameplay" || layoutNeedsFacecam(layout.layout)) {
    return "0,0,100,100";
  }
  return "";
}

function resolveWebcamPlacement(layout: AssemblyLayout): WebcamPlacement {
  if (layout.placementMode === "automatic") {
    return "automatic";
  }
  return layout.webcamPlacement;
}

function verticalPanelShares(
  directorLayout: string,
  facecam: string,
): {
  webcamPanelShare?: number;
  gameplayPanelShare?: number;
} {
  if (directorLayout === "balanced") {
    return balancedPanelSharesForCrop(
      parsePercentRect(facecam),
      DEFAULT_SOURCE_PIXELS,
    );
  }
  if (directorLayout === "reaction") {
    return { webcamPanelShare: 0.45, gameplayPanelShare: 0.55 };
  }
  return {};
}

/** One composition spec for preview and Director render — not preview-only. */
export function buildExportCompositionSpec(layout: AssemblyLayout): ExportCompositionSpec {
  const facecam = resolvedFacecam(layout);
  const gameplay = resolvedGameplay(layout);
  const webcamCrop = parsePercentRect(facecam);
  const gameplayCrop = parsePercentRect(gameplay);
  const hasFacecam = Boolean(webcamCrop) && layoutNeedsFacecam(layout.layout);
  const directorLayout = toDirectorLayout(layout.layout);
  const cameraShape = layout.layout === "floating" && layout.cameraShape === "rectangular"
    ? "circular"
    : layout.cameraShape;
  return {
    contractVersion: DIRECTOR_COMPOSITION_CONTRACT,
    evidenceOrigin: "creator",
    desktopLayout: directorLayout,
    layout: directorLayout,
    placementMode: layout.placementMode,
    webcamPlacement: resolveWebcamPlacement(layout),
    cameraShape,
    maskShape: cameraShape,
    facecam,
    gameplay,
    cameraSize: layout.cameraSize,
    cameraX: layout.cameraX,
    cameraY: layout.cameraY,
    region: hasFacecam ? facecam : "-",
    safeFallback: layout.layout === "blurred" || layout.layout === "full" || !hasFacecam,
    horizontal: { layout: "full" },
    vertical: {
      layout: directorLayout,
      ...verticalPanelShares(directorLayout, facecam),
    },
    webcam: {
      hasFacecam,
      confidence: hasFacecam ? "high" : "none",
      crop: webcamCrop ?? undefined,
      corner: webcamCrop
        ? webcamCrop.x >= 0.5
          ? "top-right"
          : "top-left"
        : undefined,
      maskShape: hasFacecam ? cameraShape : undefined,
      regionArg: hasFacecam ? facecam : undefined,
      cropRatio: webcamCrop
        ? { unit: "ratio", ...webcamCrop }
        : undefined,
    },
    gameplayCrop: gameplayCrop ?? undefined,
  };
}

export function defaultAssemblyLayout(overrides?: Partial<AssemblyLayout>): AssemblyLayout {
  return {
    layout: "full",
    facecam: "",
    gameplay: "",
    cameraSize: 35,
    cameraX: 92,
    cameraY: 80,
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
    cameraShape: "circular",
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
