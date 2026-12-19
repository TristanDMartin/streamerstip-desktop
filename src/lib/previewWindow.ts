/** Match Rust `runtime::PREVIEW_WINDOW_MS` (DF-87: shorter on-demand windows). */
export const PREVIEW_WINDOW_MS = 30_000;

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

export function previewWindowCoversRange(
  startMs: number,
  endMs: number,
  windowStartMs: number,
  windowMs: number = PREVIEW_WINDOW_MS,
): boolean {
  const start = Math.max(0, Math.floor(startMs));
  const end = Math.max(start, Math.floor(endMs));
  const windowStart = Math.max(0, Math.floor(windowStartMs));
  const windowEnd = windowStart + Math.max(1, windowMs);
  if (end - start > windowMs) {
    return previewWindowCovers(start, windowStart, windowMs);
  }
  return start >= windowStart && end <= windowEnd;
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
      // MP4 packet tails may extend beyond the nominal window.
      Math.max(0, input.windowStartMs) + windowMs,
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

export type BoundedSeekPlan =
  | { kind: "play_local"; sourceMs: number; previewTimeSec: number; resumePlaying: boolean }
  | {
      kind: "prepare_window";
      sourceMs: number;
      windowStartMs: number;
      resumePlaying: boolean;
    }
  | { kind: "source_ended"; sourceMs: number; resumePlaying: false };

/** Seek/scrub plan. Paused seeks keep resumePlaying false after window prep. */
export function resolveBoundedSeekPlan(input: {
  sourceMs: number;
  sourceDurationMs: number;
  windowStartMs: number;
  windowMs?: number;
  isPlaying: boolean;
}): BoundedSeekPlan {
  const action = resolveBoundedPlaybackAction(input);
  if (action.kind === "source_ended") {
    return {
      kind: "source_ended",
      sourceMs: Math.max(0, Math.floor(input.sourceDurationMs)),
      resumePlaying: false,
    };
  }
  if (action.kind === "play_local") {
    return {
      kind: "play_local",
      sourceMs: Math.max(0, Math.floor(input.sourceMs)),
      previewTimeSec: action.previewTimeSec,
      resumePlaying: input.isPlaying,
    };
  }
  return {
    kind: "prepare_window",
    sourceMs: action.sourceMs,
    windowStartMs: action.windowStartMs,
    resumePlaying: input.isPlaying,
  };
}

export type PreviewRequestToken = {
  generation: number;
  expectedWindowStartMs: number;
  sourceMs: number;
};

/** Bump generation so rapid scrub supersedes in-flight prepares. */
export function nextPreviewRequestToken(
  previousGeneration: number,
  sourceMs: number,
  sourceDurationMs: number,
  windowMs: number = PREVIEW_WINDOW_MS,
): PreviewRequestToken {
  const expectedWindowStartMs = alignPreviewWindowStart(
    sourceMs,
    sourceDurationMs,
    windowMs,
  );
  return {
    generation: previousGeneration + 1,
    expectedWindowStartMs,
    sourceMs: Math.max(0, Math.floor(sourceMs)),
  };
}

export function shouldAcceptPreparedWindow(input: {
  active: PreviewRequestToken | null;
  arrivedWindowStartMs: number;
  arrivedGeneration?: number;
  acceptCoveringWindow?: boolean;
}): boolean {
  if (!input.active) return true;
  if (
    input.arrivedGeneration != null &&
    input.arrivedGeneration !== input.active.generation
  ) {
    return false;
  }
  return input.arrivedWindowStartMs === input.active.expectedWindowStartMs ||
    Boolean(input.acceptCoveringWindow && previewWindowCovers(input.active.sourceMs, input.arrivedWindowStartMs));
}

/** Optional adjacent prefetch targets (Guard must still admit each prepare). */
export function adjacentPrefetchSourceMs(input: {
  windowStartMs: number;
  sourceDurationMs: number;
  windowMs?: number;
  guardAllowsPrefetch: boolean;
}): number[] {
  if (!input.guardAllowsPrefetch) return [];
  const windowMs = input.windowMs ?? PREVIEW_WINDOW_MS;
  const duration = Math.max(0, Math.floor(input.sourceDurationMs));
  const start = Math.max(0, Math.floor(input.windowStartMs));
  const targets: number[] = [];
  const next = start + windowMs;
  if (next < duration) targets.push(next);
  const prev = start - windowMs;
  if (prev >= 0) targets.push(prev);
  return targets;
}

export function finalPartialWindowStart(
  sourceDurationMs: number,
  windowMs: number = PREVIEW_WINDOW_MS,
): number {
  return alignPreviewWindowStart(
    Math.max(0, sourceDurationMs - 1),
    sourceDurationMs,
    windowMs,
  );
}

export function cancelObsoletePreviewSchedule(input: {
  timerId: number | null;
  clearTimer: (id: number) => void;
}): null {
  if (input.timerId != null) {
    input.clearTimer(input.timerId);
  }
  return null;
}
