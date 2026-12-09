import type { AssemblyLayout } from "../types";

/** Named Director presets for R4 prep (preview/composition only — no encode). */
export const DIRECTOR_PRESETS = [
  {
    id: "balanced-split",
    label: "Balanced Split",
    layout: "balanced" as const,
    note: "Split facecam + gameplay when webcam localization is confident.",
  },
  {
    id: "gameplay-focus",
    label: "Gameplay Focus",
    layout: "gameplay-heavy" as const,
    note: "Gameplay-dominant vertical; facecam reserved when evidence exists.",
  },
  {
    id: "reaction-focus",
    label: "Reaction Focus",
    layout: "gaming" as const,
    note: "Speaker-forward when a full webcam region is localized (not face-only).",
  },
  {
    id: "gameplay-only",
    label: "Gameplay Only",
    layout: "gameplay" as const,
    note: "Full gameplay frame; no facecam overlay.",
  },
  {
    id: "safe-fit",
    label: "Safe Fit",
    layout: "blurred" as const,
    note: "Safe fitted full-frame fallback when webcam crop is unreliable.",
  },
] as const;

export const STUDIO_LAYOUT_CYCLE: readonly AssemblyLayout["layout"][] = [
  "full",
  "gameplay",
  "gaming",
  "gameplay-heavy",
  "balanced",
  "floating",
  "blurred",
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

export function applySafeStudioLayout(
  composition: AssemblyLayout,
  nextLayout: AssemblyLayout["layout"],
  hasFacecamEvidence: boolean,
): { settings: AssemblyLayout; note: string } {
  if (layoutNeedsFacecam(nextLayout) && !hasFacecamEvidence) {
    return {
      settings: {
        ...composition,
        layout: "blurred",
        facecam: "",
        gameplay: composition.gameplay || "0,0,100,100",
      },
      note: `Auto Layout wanted ${nextLayout}, but no facecam evidence is available. Studio kept a safe fitted full-frame layout. Set camera crop manually if needed.`,
    };
  }
  if (nextLayout === "full" || nextLayout === "blurred" || nextLayout === "gameplay") {
    return {
      settings: {
        ...composition,
        layout: nextLayout,
        facecam: nextLayout === "gameplay" ? "" : composition.facecam,
        gameplay: composition.gameplay || "0,0,100,100",
      },
      note: `Composition layout set to ${nextLayout}. Vertical preview follows this layout; horizontal source stays uncropped.`,
    };
  }
  return {
    settings: {
      ...composition,
      layout: nextLayout,
      facecam: composition.facecam || "70,5,28,32",
      gameplay: composition.gameplay || "0,0,100,70",
      cameraSize: composition.cameraSize || 31,
      cameraX: composition.cameraX || 92,
      cameraY: composition.cameraY || 8,
    },
    note: `Composition layout set to ${nextLayout}. Vertical preview shows the live composition; horizontal stays the source view.`,
  };
}

export function verticalObjectPosition(composition: AssemblyLayout): string {
  if (composition.layout === "floating") {
    return `${composition.cameraX}% ${composition.cameraY}%`;
  }
  if (layoutNeedsFacecam(composition.layout)) {
    return `${composition.cameraX}% ${Math.min(100, composition.cameraY + 20)}%`;
  }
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
