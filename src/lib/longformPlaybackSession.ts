/** Persist source-relative review position across project reopen. */

export type LongformPlaybackSession = {
  projectId: string;
  mediaId: string;
  sourceDurationMs: number;
  sourcePlayheadMs: number;
  updatedAt: number;
};

export function longformSessionStorageKey(projectId: string, mediaId: string): string {
  return `tippy-longform-playhead:${projectId}:${mediaId}`;
}

export function buildLongformPlaybackSession(input: {
  projectId: string;
  mediaId: string;
  sourceDurationMs: number;
  sourcePlayheadMs: number;
  nowMs?: number;
}): LongformPlaybackSession {
  const duration = Math.max(0, Math.floor(input.sourceDurationMs));
  const playhead = Math.max(
    0,
    Math.min(duration, Math.floor(input.sourcePlayheadMs)),
  );
  return {
    projectId: input.projectId,
    mediaId: input.mediaId,
    sourceDurationMs: duration,
    sourcePlayheadMs: playhead,
    updatedAt: input.nowMs ?? Date.now(),
  };
}

export function readLongformPlaybackSession(
  storage: Pick<Storage, "getItem">,
  projectId: string,
  mediaId: string,
): LongformPlaybackSession | null {
  const raw = storage.getItem(longformSessionStorageKey(projectId, mediaId));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<LongformPlaybackSession>;
    if (
      parsed.projectId !== projectId ||
      parsed.mediaId !== mediaId ||
      typeof parsed.sourceDurationMs !== "number" ||
      typeof parsed.sourcePlayheadMs !== "number"
    ) {
      return null;
    }
    return buildLongformPlaybackSession({
      projectId,
      mediaId,
      sourceDurationMs: parsed.sourceDurationMs,
      sourcePlayheadMs: parsed.sourcePlayheadMs,
      nowMs: typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
    });
  } catch {
    return null;
  }
}

export function writeLongformPlaybackSession(
  storage: Pick<Storage, "setItem">,
  session: LongformPlaybackSession,
): void {
  storage.setItem(
    longformSessionStorageKey(session.projectId, session.mediaId),
    JSON.stringify(session),
  );
}

/** When probe duration changes, clamp stored playhead; keep source clock authoritative. */
export function reconcileLongformSessionOnReopen(input: {
  session: LongformPlaybackSession | null;
  sourceDurationMs: number;
}): { playheadMs: number; sourceDurationMs: number } {
  const duration = Math.max(0, Math.floor(input.sourceDurationMs));
  if (!input.session) {
    return { playheadMs: 0, sourceDurationMs: duration };
  }
  return {
    sourceDurationMs: duration,
    playheadMs: Math.max(0, Math.min(duration, input.session.sourcePlayheadMs)),
  };
}
