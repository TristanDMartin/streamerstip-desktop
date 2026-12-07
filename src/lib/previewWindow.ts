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
