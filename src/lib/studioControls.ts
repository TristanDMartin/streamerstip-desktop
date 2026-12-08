export type StudioAspect = "16:9" | "9:16" | "1:1" | "4:5";

export const STUDIO_ASPECTS: readonly StudioAspect[] = [
  "16:9",
  "9:16",
  "1:1",
  "4:5",
];

export function normalizeStudioAspect(value: string | null | undefined): StudioAspect {
  if (value === "9:16" || value === "1:1" || value === "4:5" || value === "16:9") {
    return value;
  }
  return "16:9";
}

export function aspectRatioCss(aspect: StudioAspect): string {
  switch (aspect) {
    case "9:16":
      return "9 / 16";
    case "1:1":
      return "1 / 1";
    case "4:5":
      return "4 / 5";
    default:
      return "16 / 9";
  }
}

export type TrackFlags = {
  visible: boolean;
  locked: boolean;
};

export type TrackFlagMap = Record<string, TrackFlags>;

export const DEFAULT_TRACK_FLAGS: TrackFlagMap = {
  overlay: { visible: true, locked: false },
  v1: { visible: true, locked: false },
  a1: { visible: true, locked: false },
  captions: { visible: true, locked: false },
};

export function readTrackFlags(raw: unknown): TrackFlagMap {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_TRACK_FLAGS };
  }
  const next: TrackFlagMap = { ...DEFAULT_TRACK_FLAGS };
  for (const key of Object.keys(DEFAULT_TRACK_FLAGS)) {
    const value = (raw as Record<string, Partial<TrackFlags>>)[key];
    if (!value || typeof value !== "object") continue;
    next[key] = {
      visible: value.visible !== false,
      locked: Boolean(value.locked),
    };
  }
  return next;
}

/** Snap timeline ms to nearby clip edges / playhead magnets when enabled. */
export function snapTimelineMs(
  ms: number,
  points: readonly number[],
  thresholdMs: number,
): number {
  if (thresholdMs <= 0 || points.length === 0) {
    return ms;
  }
  let best = ms;
  let bestDist = thresholdMs;
  for (const point of points) {
    const dist = Math.abs(point - ms);
    if (dist <= bestDist) {
      bestDist = dist;
      best = point;
    }
  }
  return best;
}

export function collectSnapPoints(
  clips: ReadonlyArray<{ timelineInMs: number; sourceInMs: number; sourceOutMs: number }>,
  duration: number,
): number[] {
  const points = new Set<number>([0, Math.max(0, duration)]);
  for (const clip of clips) {
    points.add(clip.timelineInMs);
    points.add(clip.timelineInMs + Math.max(0, clip.sourceOutMs - clip.sourceInMs));
  }
  return [...points].sort((a, b) => a - b);
}

export function isPlaceholderCaption(text: string | null | undefined): boolean {
  const value = (text ?? "").trim();
  return value.length === 0 || value === "Caption";
}

export {
  isVideoTrackId,
  isAudioTrackId,
  compositionVideoClips,
  compositionAudioClips,
  resolveCompositionAt,
  compositionDurationMs,
  hasPlayableContent,
  NO_CONTENT_TO_PLAY,
} from "./timelineCompositionPlayback";

import { compositionVideoClips as compositionVideoClipsImpl } from "./timelineCompositionPlayback";

/**
 * @deprecated Use compositionVideoClips / resolveCompositionAt (composition-driven ED-019).
 * Alias: all playable video clips in timeline order — not V1-prefer fallback.
 */
export function resolvePrimaryVideoClips<
  T extends { track: string; sourceInMs: number; sourceOutMs: number; timelineInMs: number },
>(clips: readonly T[]): T[] {
  return compositionVideoClipsImpl(clips) as T[];
}
