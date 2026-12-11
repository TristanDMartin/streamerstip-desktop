import { logPlaybackDiagnostic } from "../api";

export type PlaybackDiagEvent = {
  at: string;
  tag: string;
  sourcePath: string;
  src?: string;
  readyState?: number;
  networkState?: number;
  currentTime?: number;
  videoWidth?: number;
  videoHeight?: number;
  error?: string;
  detail?: string;
};

function enabled(): boolean {
  if (typeof localStorage !== "undefined" && localStorage.getItem("tippy-playback-diag") === "1") {
    return true;
  }
  return Boolean(import.meta.env?.DEV);
}

export function playbackDiagEnabled(): boolean {
  return enabled();
}

export function snapshotVideo(video: HTMLVideoElement | null | undefined): Omit<PlaybackDiagEvent, "at" | "tag" | "sourcePath"> {
  if (!video) {
    return { detail: "no-element" };
  }
  const err = video.error;
  return {
    src: video.currentSrc || video.src || undefined,
    readyState: video.readyState,
    networkState: video.networkState,
    currentTime: video.currentTime,
    videoWidth: video.videoWidth,
    videoHeight: video.videoHeight,
    error: err ? `code=${err.code} ${err.message}` : undefined,
  };
}

export function recordPlaybackDiag(
  tag: string,
  sourcePath: string,
  video?: HTMLVideoElement | null,
  extra?: { detail?: string; error?: string },
): void {
  if (!enabled()) return;
  const payload: PlaybackDiagEvent = {
    at: new Date().toISOString(),
    tag,
    sourcePath,
    ...snapshotVideo(video),
    ...extra,
  };
  void logPlaybackDiagnostic(JSON.stringify(payload)).catch(() => undefined);
}

export function bindPlaybackDiagnostics(
  video: HTMLVideoElement,
  sourcePath: string,
): () => void {
  if (!enabled()) return () => undefined;
  const handlers: Array<[keyof HTMLVideoElementEventMap, EventListener]> = [
    ["loadedmetadata", () => recordPlaybackDiag("loadedmetadata", sourcePath, video)],
    ["loadeddata", () => recordPlaybackDiag("loadeddata", sourcePath, video)],
    ["canplay", () => recordPlaybackDiag("canplay", sourcePath, video)],
    ["seeking", () => recordPlaybackDiag("seeking", sourcePath, video)],
    ["seeked", () => recordPlaybackDiag("seeked", sourcePath, video)],
    ["playing", () => recordPlaybackDiag("playing", sourcePath, video)],
    ["pause", () => recordPlaybackDiag("pause", sourcePath, video)],
    ["ended", () => recordPlaybackDiag("ended", sourcePath, video)],
    ["error", () => recordPlaybackDiag("error", sourcePath, video)],
    ["emptied", () => recordPlaybackDiag("emptied", sourcePath, video)],
    ["abort", () => recordPlaybackDiag("abort", sourcePath, video)],
  ];
  for (const [name, listener] of handlers) {
    video.addEventListener(name, listener);
  }
  recordPlaybackDiag("mount", sourcePath, video, { detail: video.currentSrc || video.src });
  return () => {
    recordPlaybackDiag("unmount", sourcePath, video);
    for (const [name, listener] of handlers) {
      video.removeEventListener(name, listener);
    }
  };
}