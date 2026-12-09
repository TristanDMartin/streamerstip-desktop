/** Composition-driven timeline playback (ED-019). Not V1-only / V1-prefer fallback. */

export type TimelineClipLike = {
  track: string;
  sourceInMs: number;
  sourceOutMs: number;
  timelineInMs: number;
  clipId?: string;
  mediaId?: string;
};

export type CompositionSegment =
  | {
      kind: "video";
      clip: TimelineClipLike;
      sourceMs: number;
    }
  | {
      kind: "audio";
      clip: TimelineClipLike;
      sourceMs: number;
    }
  | { kind: "gap" }
  | { kind: "empty" };

export const NO_CONTENT_TO_PLAY = "No content to play";

export function isVideoTrackId(track: string | null | undefined): boolean {
  return Boolean(track && /^v\d+$/i.test(track));
}

export function isAudioTrackId(track: string | null | undefined): boolean {
  return Boolean(track && /^a\d+$/i.test(track));
}

export function clipSpanMs(clip: Pick<TimelineClipLike, "sourceInMs" | "sourceOutMs">): number {
  return Math.max(0, clip.sourceOutMs - clip.sourceInMs);
}

export function clipEndMs(clip: TimelineClipLike): number {
  return clip.timelineInMs + clipSpanMs(clip);
}

export function isPlayableClip(clip: TimelineClipLike): boolean {
  return clipSpanMs(clip) > 0;
}

export function compositionDurationMs(clips: readonly TimelineClipLike[]): number {
  let end = 0;
  for (const clip of clips) {
    if (!isPlayableClip(clip)) continue;
    end = Math.max(end, clipEndMs(clip));
  }
  return end;
}

export function hasPlayableContent(clips: readonly TimelineClipLike[]): boolean {
  return clips.some(isPlayableClip);
}

function trackRank(track: string): number {
  const match = /^[va](\d+)$/i.exec(track);
  return match ? Number(match[1]) : 999;
}

function clipsCovering(
  clips: readonly TimelineClipLike[],
  timelineMs: number,
  predicate: (track: string) => boolean,
): TimelineClipLike[] {
  return clips
    .filter(
      (clip) =>
        predicate(clip.track) &&
        isPlayableClip(clip) &&
        timelineMs >= clip.timelineInMs &&
        timelineMs < clipEndMs(clip),
    )
    .slice()
    .sort((a, b) => trackRank(a.track) - trackRank(b.track) || a.timelineInMs - b.timelineInMs);
}

export function videoClipsCovering(
  clips: readonly TimelineClipLike[],
  timelineMs: number,
): TimelineClipLike[] {
  return clipsCovering(clips, timelineMs, isVideoTrackId);
}

export function audioClipsCovering(
  clips: readonly TimelineClipLike[],
  timelineMs: number,
): TimelineClipLike[] {
  return clipsCovering(clips, timelineMs, isAudioTrackId);
}

export function sourceMsAtTimeline(clip: TimelineClipLike, timelineMs: number): number {
  const offset = Math.max(0, timelineMs - clip.timelineInMs);
  return clip.sourceInMs + Math.min(clipSpanMs(clip), offset);
}

/**
 * Resolve what the edited composition shows/hears at a timeline playhead.
 * Video layers win over audio-only; empty span inside duration is a gap (black);
 * no clips at all is empty.
 */
export function resolveCompositionAt(
  clips: readonly TimelineClipLike[],
  timelineMs: number,
): CompositionSegment {
  if (!hasPlayableContent(clips)) {
    return { kind: "empty" };
  }
  const duration = compositionDurationMs(clips);
  if (timelineMs < 0 || timelineMs >= duration) {
    return { kind: "gap" };
  }
  const video = videoClipsCovering(clips, timelineMs)[0];
  if (video) {
    return {
      kind: "video",
      clip: video,
      sourceMs: sourceMsAtTimeline(video, timelineMs),
    };
  }
  const audio = audioClipsCovering(clips, timelineMs)[0];
  if (audio) {
    return {
      kind: "audio",
      clip: audio,
      sourceMs: sourceMsAtTimeline(audio, timelineMs),
    };
  }
  return { kind: "gap" };
}

/** All video clips in timeline order — the visual composition spine. */
export function compositionVideoClips<T extends TimelineClipLike>(
  clips: readonly T[],
): T[] {
  return clips
    .filter((clip) => isVideoTrackId(clip.track) && isPlayableClip(clip))
    .slice()
    .sort((a, b) => a.timelineInMs - b.timelineInMs || trackRank(a.track) - trackRank(b.track));
}

/** All audio clips in timeline order. */
export function compositionAudioClips<T extends TimelineClipLike>(
  clips: readonly T[],
): T[] {
  return clips
    .filter((clip) => isAudioTrackId(clip.track) && isPlayableClip(clip))
    .slice()
    .sort((a, b) => a.timelineInMs - b.timelineInMs || trackRank(a.track) - trackRank(b.track));
}
