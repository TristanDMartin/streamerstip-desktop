import type { CanonicalIntelligenceReadiness } from "../types";

export type RecordingPlaybackReadiness =
  | "imported"
  | "preparing_playback"
  | "playback_available"
  | "playback_failed"
  | "ready_for_ai"
  | "analysis_unavailable";

export interface PlaybackElementSignals {
  verified: boolean;
  failed: boolean;
  preparing: boolean;
}

export const RECORDING_PLAYBACK_READINESS_LABEL: Record<
  RecordingPlaybackReadiness,
  string
> = {
  imported: "Imported",
  preparing_playback: "Preparing playback",
  playback_available: "Playback available",
  playback_failed: "Playback failed",
  ready_for_ai: "Ready for AI",
  analysis_unavailable: "Analysis unavailable",
};

export function resolveRecordingPlaybackReadiness(input: {
  hasMedia: boolean;
  probeComplete: boolean;
  importPreparing: boolean;
  previewPreparing: boolean;
  heavyOffline: boolean;
  compatibleState: "ready" | "needs-copy" | "working" | "failed";
  element: PlaybackElementSignals;
  intelligence?: CanonicalIntelligenceReadiness | null;
}): RecordingPlaybackReadiness {
  if (!input.hasMedia) {
    return "imported";
  }
  if (input.element.failed || input.compatibleState === "failed") {
    return "playback_failed";
  }
  if (
    input.importPreparing ||
    input.previewPreparing ||
    input.compatibleState === "working" ||
    input.compatibleState === "needs-copy" ||
    input.element.preparing ||
    input.heavyOffline
  ) {
    return "preparing_playback";
  }
  if (!input.probeComplete) {
    return "imported";
  }
  if (!input.element.verified) {
    return input.compatibleState === "ready" ? "preparing_playback" : "imported";
  }
  const intelligenceBlocked = input.intelligence?.blockedReason?.trim();
  if (intelligenceBlocked) {
    return "analysis_unavailable";
  }
  if (input.intelligence?.canRun) {
    return "ready_for_ai";
  }
  return "playback_available";
}

export function readinessAllowsAiRequest(
  readiness: RecordingPlaybackReadiness,
): boolean {
  return readiness === "ready_for_ai" || readiness === "playback_available";
}