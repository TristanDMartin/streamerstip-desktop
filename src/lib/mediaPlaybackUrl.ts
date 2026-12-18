import { convertFileSrc } from "@tauri-apps/api/core";

export function normalizePathForCompare(value: string): string {
  return value.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

export function pathWithinDataDir(dataDir: string, filePath: string): boolean {
  if (!dataDir.trim() || !filePath.trim()) {
    return false;
  }
  const root = normalizePathForCompare(dataDir);
  const candidate = normalizePathForCompare(filePath);
  return candidate === root || candidate.startsWith(`${root}/`);
}

/** Loopback preview server URL for `<video>` (WebView2 / WebKit). */
export function loopbackVideoUrl(previewOrigin: string, absolutePath: string): string {
  const origin = previewOrigin.replace(/\/$/, "");
  return `${origin}/v/${encodeURIComponent(absolutePath)}`;
}

export function videoPlaybackSrc(
  previewOrigin: string,
  absolutePath: string,
): string {
  if (previewOrigin.trim()) {
    return loopbackVideoUrl(previewOrigin, absolutePath);
  }
  return convertFileSrc(absolutePath);
}

export function needsLoopbackPlaybackPrep(
  previewOrigin: string,
  dataDir: string,
  sourcePath: string,
): boolean {
  if (!previewOrigin.trim() || !sourcePath.trim()) {
    return false;
  }
  return !pathWithinDataDir(dataDir, sourcePath);
}