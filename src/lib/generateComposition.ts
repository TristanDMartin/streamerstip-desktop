import type { AssemblyLayout } from "../types";
import {
  engineMismatchPrompt,
  type EngineIdentity,
} from "./enginePin";
import {
  buildExportCompositionSpec,
  type CameraShape,
  type ExportCompositionSpec,
} from "./exportCompositionSpec";
import { layoutNeedsFacecam } from "./studioLayout";
import {
  WEBCAM_MISSING_PROMPT,
  isGenericTopRightFallback,
  reliableWebcamCrop,
  type WebcamGeometry,
} from "./webcamGeometry";

export const DIRECTOR_ASSEMBLY_WORKER = "desktopAssembly.ts";
export const LEGACY_SCANNER_DIRECTOR_WORKER = "desktopDirector.ts";

export type GenerateLayoutId =
  | "floating-webcam"
  | "balanced-split"
  | "gameplay-only"
  | "horizontal-full";

export const GENERATE_LAYOUTS: readonly {
  id: GenerateLayoutId;
  label: string;
  layout: AssemblyLayout["layout"];
  orientation: "horizontal" | "vertical";
}[] = [
  {
    id: "floating-webcam",
    label: "Floating Webcam",
    layout: "floating",
    orientation: "vertical",
  },
  {
    id: "balanced-split",
    label: "Balanced Split",
    layout: "balanced",
    orientation: "vertical",
  },
  {
    id: "gameplay-only",
    label: "Gameplay Only",
    layout: "gameplay",
    orientation: "vertical",
  },
  {
    id: "horizontal-full",
    label: "Horizontal Full",
    layout: "full",
    orientation: "horizontal",
  },
] as const;

export type GeneratePreparation =
  | {
      ok: true;
      spec: ExportCompositionSpec;
      settings: AssemblyLayout;
      worker: typeof DIRECTOR_ASSEMBLY_WORKER;
    }
  | {
      ok: false;
      code: "webcam-missing" | "webcam-generic-forbidden" | "engine-sha-mismatch";
      prompt: string;
      worker: typeof DIRECTOR_ASSEMBLY_WORKER;
    };

export function scannerExportWorker(): typeof DIRECTOR_ASSEMBLY_WORKER {
  return DIRECTOR_ASSEMBLY_WORKER;
}

export function recommendedGenerateLayout(input: {
  hasReliableWebcam: boolean;
  orientation: "horizontal" | "vertical";
}): GenerateLayoutId {
  if (input.orientation === "horizontal") {
    return "horizontal-full";
  }
  return input.hasReliableWebcam ? "floating-webcam" : "gameplay-only";
}

export function hasReliableWebcamGeometry(input: {
  facecam?: string | null;
  geometry?: WebcamGeometry | null;
}): boolean {
  return Boolean(
    reliableWebcamCrop({
      crop: input.facecam,
      geometry: input.geometry,
    }),
  );
}

export type PortraitLayout = "floating" | "balanced" | "gameplay";

export function resolvePortraitLayout(input: {
  requested?: string | null;
  facecam?: string | null;
  geometry?: Pick<WebcamGeometry, "crop" | "confidence" | "source"> | null;
}): PortraitLayout {
  const crop = reliableWebcamCrop({
    crop: input.facecam,
    geometry: input.geometry,
  });
  const requested = canonicalScannerLayout(input.requested ?? "");
  if (requested === "gameplay") {
    return "gameplay";
  }
  if (requested === "balanced") {
    return crop ? "balanced" : "gameplay";
  }
  if (requested === "floating") {
    return crop ? "floating" : "gameplay";
  }
  return crop ? "floating" : "gameplay";
}

/** Vertical Export must not keep Horizontal Full / Fit as the portrait layout. */
export function resolveScannerExportLayout(input: {
  orientation: "horizontal" | "vertical";
  layout: string;
  facecam?: string | null;
  webcamGeometry?: WebcamGeometry | null;
}): AssemblyLayout["layout"] {
  if (input.orientation === "horizontal") {
    return "full";
  }
  return resolvePortraitLayout({
    requested: input.layout,
    facecam: input.facecam,
    geometry: input.webcamGeometry,
  });
}

/** 1080×1920 is not a finished portrait clip when the 16:9 frame is letterboxed. */
export function isFinishedPortraitClip(input: {
  width?: number;
  height?: number;
  orientation?: "horizontal" | "vertical";
  layout: string;
  letterboxed?: boolean;
}): boolean {
  const canvasPortrait = input.orientation === "vertical" ||
    (typeof input.width === "number" &&
      typeof input.height === "number" &&
      input.height > input.width);
  if (!canvasPortrait || input.letterboxed) {
    return false;
  }
  const layout = canonicalScannerLayout(input.layout) ?? input.layout;
  return layout === "floating" || layout === "balanced" || layout === "gameplay";
}

export function recommendedGenerateLayoutForDetection(input: {
  detection: "detected" | "none" | "unavailable" | "uncertain";
  orientation: "horizontal" | "vertical";
}): { layout: GenerateLayoutId; fallbackNotice: string | null } {
  if (input.orientation === "horizontal") {
    return { layout: "horizontal-full", fallbackNotice: null };
  }
  if (input.detection === "detected") {
    return { layout: "floating-webcam", fallbackNotice: null };
  }
  if (input.detection === "none") {
    return { layout: "gameplay-only", fallbackNotice: null };
  }
  return {
    layout: "gameplay-only",
    fallbackNotice:
      input.detection === "unavailable"
        ? "Detection unavailable. Gameplay Only is a fallback; webcam was not ruled out."
        : "Detection uncertain. Gameplay Only is a fallback; webcam was not ruled out.",
  };
}

export function canonicalScannerLayout(
  layout: string,
): AssemblyLayout["layout"] | null {
  switch (layout) {
    case "full":
    case "horizontal-full":
      return "full";
    case "balanced":
    case "balanced-split":
      return "balanced";
    case "floating":
    case "floating-webcam":
      return "floating";
    case "gameplay":
    case "gameplay-only":
      return "gameplay";
    default:
      return null;
  }
}

export function previewAndRenderSpec(settings: AssemblyLayout): ExportCompositionSpec {
  return buildExportCompositionSpec(settings);
}

export type AssemblyRequestEnvelope = {
  compositionSpec: ExportCompositionSpec;
  facecam: string;
  gameplay: string;
  cameraShape: CameraShape;
};

/** JSON envelope Generate writes onto desktopAssembly.ts (compositionSpec required). */
export function buildAssemblyRequestEnvelope(
  spec: ExportCompositionSpec,
): AssemblyRequestEnvelope {
  return {
    compositionSpec: spec,
    facecam: spec.facecam,
    gameplay: spec.gameplay,
    cameraShape: spec.cameraShape,
  };
}

export function assemblyJsonHasCircularMask(raw: string): boolean {
  let parsed: {
    compositionSpec?: {
      maskShape?: string;
      webcam?: { maskShape?: string };
    };
  };
  try {
    parsed = JSON.parse(raw) as typeof parsed;
  } catch {
    return false;
  }
  return (
    parsed.compositionSpec?.maskShape === "circular" &&
    parsed.compositionSpec.webcam?.maskShape === "circular"
  );
}

export function prepareGenerate(input: {
  orientation: "horizontal" | "vertical";
  settings: AssemblyLayout;
  storedGeometry?: WebcamGeometry | null;
  engine?: EngineIdentity | null;
}): GeneratePreparation {
  if (input.engine && !input.engine.matches) {
    return {
      ok: false,
      code: "engine-sha-mismatch",
      prompt: engineMismatchPrompt(input.engine),
      worker: DIRECTOR_ASSEMBLY_WORKER,
    };
  }
  const storedCrop = input.storedGeometry?.crop?.trim() ?? "";
  if (
    isGenericTopRightFallback(input.settings.facecam) ||
    isGenericTopRightFallback(storedCrop)
  ) {
    return {
      ok: false,
      code: "webcam-generic-forbidden",
      prompt: WEBCAM_MISSING_PROMPT,
      worker: DIRECTOR_ASSEMBLY_WORKER,
    };
  }
  const facecam = input.settings.facecam.trim() || storedCrop;
  const requestedLayout = canonicalScannerLayout(input.settings.layout);
  const verticalLayout =
    (requestedLayout === "floating" || requestedLayout === "balanced") && !facecam
      ? requestedLayout
      : resolveScannerExportLayout({
          orientation: "vertical",
          layout: input.settings.layout,
          facecam,
          webcamGeometry: input.storedGeometry,
        });
  const settings: AssemblyLayout = {
    ...input.settings,
    layout: input.orientation === "horizontal" ? "full" : verticalLayout,
    facecam,
  };
  const spec = previewAndRenderSpec(settings);
  if (layoutNeedsFacecam(settings.layout) && !spec.webcam?.hasFacecam) {
    return {
      ok: false,
      code: "webcam-missing",
      prompt: WEBCAM_MISSING_PROMPT,
      worker: DIRECTOR_ASSEMBLY_WORKER,
    };
  }
  return {
    ok: true,
    spec,
    settings,
    worker: DIRECTOR_ASSEMBLY_WORKER,
  };
}
