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

export function recommendedGenerateLayoutForDetection(input: {
  detection: "detected" | "none" | "unavailable" | "uncertain";
  orientation: "horizontal" | "vertical";
}): {
  layout: GenerateLayoutId;
  fallbackNotice: string | null;
  /** True only for successful webcam recognition — never for Gameplay Only fallback. */
  recognitionSucceeded: boolean;
  verticalGenerationAllowed: boolean;
} {
  if (input.orientation === "horizontal") {
    return {
      layout: "horizontal-full",
      fallbackNotice: null,
      recognitionSucceeded: false,
      verticalGenerationAllowed: true,
    };
  }
  if (input.detection === "detected") {
    return {
      layout: "floating-webcam",
      fallbackNotice: null,
      recognitionSucceeded: true,
      verticalGenerationAllowed: true,
    };
  }
  if (input.detection === "none") {
    return {
      layout: "gameplay-only",
      fallbackNotice: null,
      recognitionSucceeded: false,
      verticalGenerationAllowed: true,
    };
  }
  return {
    layout: "gameplay-only",
    fallbackNotice:
      input.detection === "unavailable"
        ? "Detection unavailable. Gameplay Only is a fallback; webcam was not ruled out."
        : "Detection uncertain. Gameplay Only is a fallback; webcam was not ruled out.",
    recognitionSucceeded: false,
    verticalGenerationAllowed: true,
  };
}

/** Desktop reads engine webcam-detection.json recognition fields (DF-86f contract). */
export function recognitionFromWebcamDetectionArtifact(raw: {
  state?: string;
  recognitionSucceeded?: boolean;
  recognitionStatus?: string;
}): { recognitionSucceeded: boolean; verticalGenerationAllowed: boolean } {
  if (typeof raw.recognitionSucceeded === "boolean") {
    return {
      recognitionSucceeded: raw.recognitionSucceeded,
      verticalGenerationAllowed: true,
    };
  }
  if (raw.recognitionStatus === "recognized" || raw.state === "detected") {
    return { recognitionSucceeded: true, verticalGenerationAllowed: true };
  }
  return { recognitionSucceeded: false, verticalGenerationAllowed: true };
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
  const settings: AssemblyLayout = {
    ...input.settings,
    layout: input.orientation === "horizontal" ? "full" : input.settings.layout,
    facecam: input.settings.facecam.trim() || storedCrop,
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
