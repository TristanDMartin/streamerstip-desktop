import {
  previewWindowCovers,
  type PreviewRequestToken,
} from "./previewWindow";

/**
 * Latest-seek-wins queue for bounded preview prepares.
 * In-flight work is superseded by bumping generation; the runner drains the newest target.
 */
export type PreviewPrepareQueue = {
  inFlight: boolean;
  queuedSourceMs: number | null;
  active: PreviewRequestToken | null;
};

export function createPreviewPrepareQueue(): PreviewPrepareQueue {
  return { inFlight: false, queuedSourceMs: null, active: null };
}

export function enqueuePreviewPrepare(
  queue: PreviewPrepareQueue,
  token: PreviewRequestToken,
): PreviewPrepareQueue {
  if (queue.inFlight) {
    return {
      ...queue,
      queuedSourceMs: token.sourceMs,
      active: token,
    };
  }
  return {
    inFlight: true,
    queuedSourceMs: null,
    active: token,
  };
}

export function finishPreviewPrepare(
  queue: PreviewPrepareQueue,
  finishedGeneration: number,
): { queue: PreviewPrepareQueue; nextSourceMs: number | null } {
  if (queue.active && queue.active.generation !== finishedGeneration) {
    // Stale finish — keep queue; drain queued if present.
    const nextSourceMs = queue.queuedSourceMs;
    return {
      queue: {
        inFlight: nextSourceMs != null,
        queuedSourceMs: null,
        active: queue.active,
      },
      nextSourceMs,
    };
  }
  const nextSourceMs = queue.queuedSourceMs;
  if (nextSourceMs == null) {
    return {
      queue: { inFlight: false, queuedSourceMs: null, active: null },
      nextSourceMs: null,
    };
  }
  return {
    queue: {
      inFlight: true,
      queuedSourceMs: null,
      active: queue.active,
    },
    nextSourceMs,
  };
}

export function isPrepareTargetObsolete(
  active: PreviewRequestToken | null,
  candidateSourceMs: number,
  _sourceDurationMs: number,
  windowMs?: number,
): boolean {
  if (!active) return false;
  // Obsolete only when the candidate is outside the active prepared window.
  return !previewWindowCovers(
    candidateSourceMs,
    active.expectedWindowStartMs,
    windowMs,
  );
}
