/** Release media element resources without inventing playback success. */

export function releaseMediaElement(video: HTMLMediaElement | null | undefined): void {
  if (!video) return;
  try {
    video.pause();
  } catch {
    // Ignore pause failures on already-detached nodes.
  }
  try {
    video.removeAttribute("src");
    video.removeAttribute("srcObject");
    while (video.firstChild) {
      video.removeChild(video.firstChild);
    }
    video.load();
  } catch {
    // Detached nodes may reject load(); resources are still dropped with src cleared.
  }
}

export function boundPreviewDimension(value: number, max: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(Math.round(value), max);
}
