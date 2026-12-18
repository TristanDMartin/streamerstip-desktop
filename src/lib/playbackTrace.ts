/** Optional WKWebView / video element tracing for Mac playback RCA. */
export function playbackTrace(event: string, detail: Record<string, unknown>): void {
  if (import.meta.env.DEV || import.meta.env.VITE_TIPPY_PLAYBACK_TRACE === "1") {
    console.info(`[playback] ${event}`, detail);
  }
}

export function snapshotVideoElement(video: HTMLVideoElement | null): Record<string, unknown> {
  if (!video) {
    return { present: false };
  }
  return {
    present: true,
    src: video.currentSrc || video.src,
    readyState: video.readyState,
    networkState: video.networkState,
    videoWidth: video.videoWidth,
    videoHeight: video.videoHeight,
    currentTime: video.currentTime,
    paused: video.paused,
    error: video.error?.message ?? null,
  };
}