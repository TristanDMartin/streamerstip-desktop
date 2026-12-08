export type TrimAtPlayheadInput = {
  readonly timelineInMs: number;
  readonly sourceInMs: number;
  readonly sourceOutMs: number;
  readonly playheadMs: number;
};

export type TrimAtPlayheadResult =
  | { readonly ok: true; readonly startMs: number; readonly endMs: number }
  | { readonly ok: false; readonly note: string };

/** Studio Trim: nearer clip edge snaps to playhead (Set In / Set Out). */
export function resolveTrimAtPlayhead(input: TrimAtPlayheadInput): TrimAtPlayheadResult {
  const clipDurationMs = Math.max(0, input.sourceOutMs - input.sourceInMs);
  const timelineOutMs = input.timelineInMs + clipDurationMs;
  if (input.playheadMs < input.timelineInMs || input.playheadMs > timelineOutMs) {
    return { ok: false, note: "Move the playhead inside the selected clip, then Trim." };
  }
  const sourceAtPlayhead = input.sourceInMs + Math.round(input.playheadMs) - input.timelineInMs;
  const midpoint = (input.timelineInMs + timelineOutMs) / 2;
  if (input.playheadMs <= midpoint) {
    return { ok: true, startMs: sourceAtPlayhead, endMs: input.sourceOutMs };
  }
  return { ok: true, startMs: input.sourceInMs, endMs: sourceAtPlayhead };
}
