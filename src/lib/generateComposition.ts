import type { AssemblyLayout } from "../types";
import {
  engineMismatchPrompt,
  type EngineIdentity,
} from "./enginePin";
import {
  buildExportCompositionSpec,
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
