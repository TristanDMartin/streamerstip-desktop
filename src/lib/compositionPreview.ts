import type { ExportCompositionSpec } from "./exportCompositionSpec";
import { GENERATE_SAVED_NOTE } from "./generateOutputFolder";
import {
  DEFAULT_SOURCE_PIXELS,
  balancedPanelSharesForCrop,
} from "./lightweightComposition";
import type { CompositionSegment } from "./timelineCompositionPlayback";

export const COMPOSITION_PREVIEW_UNAVAILABLE =
  "Composition preview cannot mount. Source playback is unavailable — check loopback /v/ or Prepare playback.";

export const COMPOSITION_REVIEW_OPENED =
  "Manual clip saved. Composition review is open.";

export type ClipPlayheadRange = {
  timelineInMs: number;
  sourceInMs: number;
  sourceOutMs: number;
};

export type CompositionPreviewMount =
  | { kind: "player"; playheadMs: number }
  | { kind: "error"; message: string };

export type WebcamPipGeometry = {
  left: string;
  top: string;
  width: string;
  borderRadius: string;
  frameWidth: string;
  frameHeight: string;
  videoWidth: string;
  videoHeight: string;
  videoLeft: string;
  videoTop: string;
};

export type CompositionPreviewGeometry = {
  layout: string;
  gameplayFit: "contain" | "cover";
  gameplayPosition: string;
  webcamPip: WebcamPipGeometry | null;
  balancedSplit: { webcamShare: number; gameplayShare: number } | null;
};

export function clipRelativePlayhead(
  playheadMs: number,
  clip: ClipPlayheadRange,
): number {
  const span = Math.max(0, clip.sourceOutMs - clip.sourceInMs);
  if (span <= 0) {
    return clip.timelineInMs;
  }
  if (playheadMs >= clip.sourceInMs && playheadMs < clip.sourceOutMs) {
    return clip.timelineInMs + (playheadMs - clip.sourceInMs);
  }
  const timelineEnd = clip.timelineInMs + span;
  if (playheadMs >= clip.timelineInMs && playheadMs < timelineEnd) {
    return playheadMs;
  }
  return clip.timelineInMs;
}

export function resolveCompositionPreviewMount(input: {
  clipReviewActive: boolean;
  hasSourcePlaybackMount: boolean;
  previewFailed: boolean;
  hasPlayableClip: boolean;
  playheadMs: number;
  selectedClip: ClipPlayheadRange | null;
}): CompositionPreviewMount {
  const playheadMs = input.selectedClip
    ? clipRelativePlayhead(input.playheadMs, input.selectedClip)
    : input.playheadMs;
  if (!input.clipReviewActive) {
    return { kind: "player", playheadMs };
  }
  if (!input.hasPlayableClip) {
    return {
      kind: "error",
      message: "Select a clip with video to preview composition.",
    };
  }
  if (input.previewFailed || !input.hasSourcePlaybackMount) {
    return { kind: "error", message: COMPOSITION_PREVIEW_UNAVAILABLE };
  }
  return { kind: "player", playheadMs };
}

export function compositionPreviewShowsPlayer(
  mount: CompositionPreviewMount,
  segmentKind: CompositionSegment["kind"],
): boolean {
  return mount.kind === "player" && segmentKind !== "empty";
}

/**
 * Vertical pane must mount the recovered CompatibleVideo `/v/` player the same
 * way as source: sourcePath + loopback prep. An empty `preview` URL (original
 * outside the data dir) must not leave a black 9:16 idle pane.
 */
export function compositionPaneMountsPlayer(input: {
  clipReviewActive: boolean;
  hasSourcePlaybackMount: boolean;
  trackVisible: boolean;
}): boolean {
  return (
    input.clipReviewActive &&
    input.hasSourcePlaybackMount &&
    input.trackVisible
  );
}

export function openCompositionReviewAfterManualClip(clipId: string): {
  selectedId: string;
  studioTool: "layouts";
  note: string;
} {
  return {
    selectedId: clipId,
    studioTool: "layouts",
    note: COMPOSITION_REVIEW_OPENED,
  };
}

export function clipReviewSuccessLooksLikeError(note: string): boolean {
  const lower = note.toLowerCase();
  return (
    lower.includes("select the clip on the timeline") ||
    note === COMPOSITION_PREVIEW_UNAVAILABLE
  );
}

export function editorNoteTone(note: string): "info" | "error" {
  if (
    !note.trim() ||
    note === COMPOSITION_REVIEW_OPENED ||
    note === GENERATE_SAVED_NOTE
  ) {
    return "info";
  }
  if (clipReviewSuccessLooksLikeError(note)) {
    return "error";
  }
  const lower = note.toLowerCase();
  if (lower.startsWith("composition layout set to")) {
    return "info";
  }
  if (
    lower.includes("missing") ||
    lower.includes("failed") ||
    lower.includes("refused") ||
    lower.includes("could not") ||
    lower.includes("unavailable") ||
    lower.includes("does not match") ||
    lower.includes("forbidden") ||
    lower.includes("blocked")
  ) {
    return "error";
  }
  return "info";
}

export function compositionPreviewGeometry(
  spec: ExportCompositionSpec,
): CompositionPreviewGeometry {
  const crop = spec.webcam?.crop;
  const cameraSize = Math.max(18, Math.min(48, spec.cameraSize || 35));
  const pip = crop && spec.webcam?.hasFacecam
    ? webcamPipGeometry({
        cameraSize,
        cameraX: spec.cameraX,
        cameraY: spec.cameraY,
        crop,
        circular: spec.maskShape === "circular" || spec.layout === "floating",
      })
    : null;
  if (spec.layout === "balanced") {
    return {
      layout: spec.layout,
      gameplayFit: "cover",
      gameplayPosition: "50% 50%",
      webcamPip: null,
      balancedSplit: balancedPreviewShares(spec),
    };
  }
  return {
    layout: spec.layout,
    gameplayFit: "cover",
    gameplayPosition: "50% 50%",
    webcamPip: spec.layout === "floating" || spec.layout === "reaction" ? pip : null,
    balancedSplit: null,
  };
}

function balancedPreviewShares(spec: ExportCompositionSpec): {
  webcamShare: number;
  gameplayShare: number;
} {
  const shares = balancedPanelSharesForCrop(
    spec.webcam?.crop ?? null,
    DEFAULT_SOURCE_PIXELS,
  );
  return {
    webcamShare: shares.webcamPanelShare,
    gameplayShare: shares.gameplayPanelShare,
  };
}

function webcamPipGeometry(input: {
  cameraSize: number;
  cameraX: number;
  cameraY: number;
  crop: { x: number; y: number; width: number; height: number };
  circular: boolean;
}): WebcamPipGeometry {
  const width = Math.max(0.04, input.crop.width);
  const height = Math.max(0.04, input.crop.height);
  const cropAspect = width / height;
  const frameWidth = cropAspect >= 1 ? "100%" : `${cropAspect * 100}%`;
  const frameHeight = cropAspect >= 1 ? `${(1 / cropAspect) * 100}%` : "100%";
  return {
    left: `${Math.max(0, input.cameraX - input.cameraSize / 2)}%`,
    top: `${Math.max(0, input.cameraY - input.cameraSize / 2)}%`,
    width: `${input.cameraSize}%`,
    borderRadius: input.circular ? "50%" : "10px",
    frameWidth,
    frameHeight,
    videoWidth: `${(1 / width) * 100}%`,
    videoHeight: `${(1 / height) * 100}%`,
    videoLeft: `${-(input.crop.x / width) * 100}%`,
    videoTop: `${-(input.crop.y / height) * 100}%`,
  };
}
