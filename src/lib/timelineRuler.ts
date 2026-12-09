const NICE_STEPS_MS = [
  1_000, 2_000, 5_000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 1_800_000,
] as const;

/** Tick times for the studio ruler. Marks follow duration and zoom, never a fake 6-slot grid. */
export function timelineRulerMarks(durationMs: number, zoomPercent: number): number[] {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return [0];
  }
  const zoom = Math.max(100, zoomPercent || 100);
  const visibleMs = durationMs * (100 / zoom);
  const step =
    NICE_STEPS_MS.find((candidate) => visibleMs / candidate <= 8) ??
    NICE_STEPS_MS[NICE_STEPS_MS.length - 1];
  const marks: number[] = [];
  for (let time = 0; time < durationMs; time += step) {
    marks.push(time);
  }
  if (marks[marks.length - 1] !== durationMs) {
    marks.push(durationMs);
  }
  return marks;
}
