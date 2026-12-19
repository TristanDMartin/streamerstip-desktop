import type { AssemblyLayout } from "../types";
import { validStoredCrop, WEBCAM_MISSING_PROMPT } from "./webcamGeometry";

/** Named Director presets for Generate — preview and render share this set. */
export const DIRECTOR_PRESETS = [
  {
    id: "floating-webcam",
    label: "Floating Webcam",
    layout: "floating" as const,
    note: "Circular webcam overlay on filled gameplay. Needs stored or detected geometry.",
  },
  {
    id: "balanced-split",
    label: "Balanced Split",
    layout: "balanced" as const,
    note: "Split facecam + gameplay (~35/65) when webcam localization is confident.",
  },
  {
    id: "gameplay-only",
    label: "Gameplay Only",
    layout: "gameplay" as const,
    note: "Full gameplay frame; no facecam overlay.",
  },
  {
    id: "horizontal-full",
    label: "Horizontal Full",
    layout: "full" as const,
    note: "Uncropped 16:9 source. Horizontal Generate always uses this.",
  },
] as const;

export const STUDIO_LAYOUT_CYCLE: readonly AssemblyLayout["layout"][] = [
  "full",
  "floating",
  "balanced",
  "gameplay",
] as const;

/** Horizontal pane keeps the uncropped source; vertical follows composition. */
export function horizontalKeepsSource(): true {
  return true;
}

/** Map selected moment quote into caption fields for Director/Create Short prep. */
export function captionFromMoment(input: {
  quote?: string | null;
  startMs: number;
  endMs: number;
}): { text: string; startMs: number; endMs: number } {
  const text = (input.quote ?? "").trim();
  return {
    text: text || "Add a caption for this moment",
    startMs: Math.max(0, input.startMs),
    endMs: Math.max(input.startMs + 500, input.endMs),
  };
}

export function nextStudioLayout(
  current: AssemblyLayout["layout"],
): AssemblyLayout["layout"] {
  const index = STUDIO_LAYOUT_CYCLE.indexOf(current);
  const next = STUDIO_LAYOUT_CYCLE[(index + 1) % STUDIO_LAYOUT_CYCLE.length];
  return next;
}

export function layoutNeedsFacecam(layout: AssemblyLayout["layout"]): boolean {
  return ["gaming", "gameplay-heavy", "balanced", "floating"].includes(layout);
}

const GAMEPLAY_ONLY_CROP = "0,0,100,100";

export function resolvePersistedWebcamCrop(
  compositionCrop: string,
  recordingCrop = "",
): string {
  return validStoredCrop(compositionCrop) || validStoredCrop(recordingCrop) || "";
}

export function applySafeStudioLayout(
  composition: AssemblyLayout,
  nextLayout: AssemblyLayout["layout"],
  _hasFacecamEvidence: boolean,
  recordingCrop = "",
): {
  settings: AssemblyLayout;
  note: string;
  tone: "info" | "error";
  canGenerate: boolean;
} {
  const storedCrop = resolvePersistedWebcamCrop(
    composition.facecam,
    recordingCrop,
  );
  if (layoutNeedsFacecam(nextLayout) && !storedCrop) {
    return {
      settings: {
        ...composition,
        layout: nextLayout,
        facecam: "",
        gameplay: composition.gameplay && composition.gameplay !== "0,0,100,70"
          ? composition.gameplay
          : "",
      },
      note: WEBCAM_MISSING_PROMPT,
      tone: "error",
      canGenerate: false,
    };
  }
  if (nextLayout === "full" || nextLayout === "blurred" || nextLayout === "gameplay") {
    return {
      settings: {
        ...composition,
        layout: nextLayout,
        facecam: storedCrop || composition.facecam,
        gameplay: nextLayout === "gameplay" ? GAMEPLAY_ONLY_CROP : composition.gameplay,
      },
      note: `Composition layout set to ${nextLayout}. Preview and Generate share this spec.`,
      tone: "info",
      canGenerate: true,
    };
  }
  return {
    settings: {
      ...composition,
      layout: nextLayout,
      facecam: storedCrop,
      gameplay:
        composition.gameplay === GAMEPLAY_ONLY_CROP ||
        composition.gameplay === "0,0,100,70"
          ? ""
          : composition.gameplay,
      cameraSize: composition.cameraSize || 35,
      cameraX: composition.cameraX || 92,
      cameraY: composition.cameraY || 80,
      cameraShape: nextLayout === "floating" ? "circular" : composition.cameraShape,
    },
    note: `Composition layout set to ${nextLayout}. Preview and Generate share this spec.`,
    tone: "info",
    canGenerate: true,
  };
}

export function verticalObjectPosition(composition: AssemblyLayout): string {
  if (composition.layout === "gameplay" || composition.layout === "gameplay-heavy") {
    return "50% 40%";
  }
  return "50% 50%";
}

export function verticalObjectFit(
  composition: AssemblyLayout,
): "contain" | "cover" {
  return composition.layout === "full" || composition.layout === "blurred"
    ? "cover"
    : "cover";
}
