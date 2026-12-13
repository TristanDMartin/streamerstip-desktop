/** Match Rust `runtime::PREVIEW_WINDOW_MS`. */
export const PREVIEW_WINDOW_MS = 120_000;

export function alignPreviewWindowStart(
  targetMs: number,
  durationMs: number,
  windowMs: number = PREVIEW_WINDOW_MS,
): number {
  const duration = Math.max(0, Math.floor(durationMs));
  const window = Math.max(1_000, Math.min(windowMs, Math.max(1_000, duration || 1_000)));
  if (duration <= window) {
    return 0;
  }
  const target = Math.max(0, Math.floor(targetMs));
  return Math.min(target, duration - window);
}

export function previewWindowCovers(
  sourceMs: number,
  windowStartMs: number,
  windowMs: number = PREVIEW_WINDOW_MS,
): boolean {
  const start = Math.max(0, windowStartMs);
  const end = start + Math.max(1, windowMs);
  return sourceMs >= start && sourceMs < end;
}

export function sourceMsToPreviewTimeSec(
  sourceMs: number,
  windowStartMs: number,
): number {
  return Math.max(0, (sourceMs - windowStartMs) / 1000);
}

export function previewTimeSecToSourceMs(
  currentTimeSec: number,
  windowStartMs: number,
): number {
  return Math.max(0, windowStartMs + currentTimeSec * 1000);
}

export type BoundedPlaybackAction =
  | { kind: "play_local"; previewTimeSec: number }
  | { kind: "prepare_window"; sourceMs: number; windowStartMs: number }
  | { kind: "source_ended" };

/**
 * Recording-review contract for heavy/bounded playback.
 * Source timeline is authoritative; the media element only covers one window.
 * Never treat element end as source end while sourceMs is still inside duration.
 */
export function resolveBoundedPlaybackAction(input: {
  sourceMs: number;
  sourceDurationMs: number;
  windowStartMs: number;
  windowMs?: number;
  elementEnded?: boolean;
}): BoundedPlaybackAction {
  const windowMs = input.windowMs ?? PREVIEW_WINDOW_MS;
  const sourceDurationMs = Math.max(0, Math.floor(input.sourceDurationMs));
  let sourceMs = Math.max(0, Math.min(sourceDurationMs, Math.floor(input.sourceMs)));
  if (sourceDurationMs <= 0 || sourceMs >= sourceDurationMs) {
    return { kind: "source_ended" };
  }
  if (input.elementEnded) {
    // Element end is a window boundary, not source end — resume at/after this window.
    sourceMs = Math.min(
      sourceDurationMs,
      Math.max(sourceMs, Math.max(0, input.windowStartMs) + windowMs),
    );
    if (sourceMs >= sourceDurationMs) {
      return { kind: "source_ended" };
    }
  } else if (previewWindowCovers(sourceMs, input.windowStartMs, windowMs)) {
    return {
      kind: "play_local",
      previewTimeSec: sourceMsToPreviewTimeSec(sourceMs, input.windowStartMs),
    };
  }
  const windowStartMs = alignPreviewWindowStart(sourceMs, sourceDurationMs, windowMs);
  return { kind: "prepare_window", sourceMs, windowStartMs };
}
