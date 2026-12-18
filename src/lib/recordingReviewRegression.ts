import { needsLoopbackPlaybackPrep } from "./mediaPlaybackUrl";
import { usesRecordingSourcePlayback } from "./v1ClippingSurface";

export interface SourcePlaybackMountInput {
  hasMedia: boolean;
  playbackDeferred: boolean;
  preview: string;
  previewOrigin: string;
  dataDir: string;
  previewSourcePath: string;
}

/** CompatibleVideo must mount while loopback prep is pending (`src=""`). */
export function resolveHasSourcePlaybackMount(
  input: SourcePlaybackMountInput,
): boolean {
  if (!input.hasMedia || input.playbackDeferred) {
    return false;
  }
  const awaitingLoopbackPrep =
    !input.preview &&
    needsLoopbackPlaybackPrep(
      input.previewOrigin,
      input.dataDir,
      input.previewSourcePath,
    );
  return Boolean(input.preview) || awaitingLoopbackPrep;
}

/** Source review transport must follow the video element, not a composition clock. */
export function shouldUseCompositionClockDuringPlay(
  clipReviewActive: boolean,
): boolean {
  return !usesRecordingSourcePlayback(clipReviewActive);
}

export function playbackAvailableRequiresDecodedElement(
  readyState: number,
  videoWidth: number,
): boolean {
  return videoWidth > 0 && readyState >= 2;
}