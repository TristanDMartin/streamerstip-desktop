/**
 * Offline contract: Director export segments must use editor clip sourceIn/Out only.
 * Mirrors service.rs export_assembly segment mapping (startSec/endSec from source_in/out).
 */

export type EditorClipRange = {
  mediaId: string;
  sourceInMs: number;
  sourceOutMs: number;
  timelineInMs: number;
};

export type ExportSegmentRange = {
  startSec: number;
  endSec: number;
  mediaId: string;
};

export type ClipRenderRangeAudit = {
  ok: boolean;
  segments: ExportSegmentRange[];
  gaps: string[];
};

export function buildExportSegmentsFromClips(
  clips: EditorClipRange[],
  probeDurationMs: number,
): ClipRenderRangeAudit {
  const gaps: string[] = [];
  const ordered = [...clips].sort((a, b) => a.timelineInMs - b.timelineInMs);
  const segments: ExportSegmentRange[] = [];
  let lastSourceEnd = 0;
  let lastTimelineEnd = 0;
  let mediaId = "";

  for (const clip of ordered) {
    if (!mediaId) mediaId = clip.mediaId;
    if (clip.mediaId !== mediaId) {
      gaps.push("mixed-media-clips");
      continue;
    }
    if (clip.sourceOutMs > probeDurationMs) {
      gaps.push(`source-out-beyond-probe:${clip.sourceOutMs}>${probeDurationMs}`);
    }
    if (clip.sourceInMs < lastSourceEnd) {
      gaps.push("overlapping-or-unordered-source");
    }
    if (clip.sourceOutMs <= clip.sourceInMs) {
      gaps.push("empty-source-range");
      continue;
    }
    if (clip.timelineInMs < lastTimelineEnd) {
      gaps.push("overlapping-timeline");
    }
    segments.push({
      mediaId: clip.mediaId,
      startSec: clip.sourceInMs / 1000,
      endSec: clip.sourceOutMs / 1000,
    });
    const span = clip.sourceOutMs - clip.sourceInMs;
    lastSourceEnd = clip.sourceOutMs;
    lastTimelineEnd = clip.timelineInMs + span;
  }

  if (segments.length === 0) {
    gaps.push("no-segments");
  }

  return {
    ok: gaps.length === 0 && segments.length > 0,
    segments,
    gaps,
  };
}

/** True when every export second comes from selected clip source ranges (not full file). */
export function exportUsesOnlySelectedSourceRange(
  audit: ClipRenderRangeAudit,
  selected: { sourceInMs: number; sourceOutMs: number },
): boolean {
  if (!audit.ok || audit.segments.length === 0) return false;
  return audit.segments.every(
    (segment) =>
      Math.round(segment.startSec * 1000) >= selected.sourceInMs &&
      Math.round(segment.endSec * 1000) <= selected.sourceOutMs,
  );
}
