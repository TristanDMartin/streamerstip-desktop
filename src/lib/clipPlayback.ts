import type { EncounterBounds, LibraryItem } from "../types";

/** Match Project/Editor / Rust `AUTO_DISCOVERY_MAX_DURATION_MS`. */
export const HEAVY_PREVIEW_DURATION_MS = 30 * 60 * 1000;
/** Match Rust `resources::HEAVY_MEDIA_BYTES`. */
export const HEAVY_MEDIA_BYTES = 8_000_000_000;

function hasUnknownMediaSize(sizeBytes?: number | null): boolean {
  return sizeBytes == null || !Number.isFinite(sizeBytes) || sizeBytes <= 0;
}

/**
 * Library/Approvals bind `sourcePath` into WebView. Long or huge originals must
 * not use convertFileSrc until a Guard-admitted proxy/preview/clip asset exists.
 * Unknown size fails closed (PERF-002) — never open an unmeasured original.
 */
export function isHeavyLibraryPreviewSource(
  item: Pick<LibraryItem, "durationMs" | "kind"> & { sizeBytes?: number | null },
): boolean {
  if (item.kind === "export" || item.kind === "clip" || item.kind === "generated") {
    return false;
  }
  const durationHeavy = (item.durationMs ?? 0) > HEAVY_PREVIEW_DURATION_MS;
  const sizeHeavy =
    hasUnknownMediaSize(item.sizeBytes) || (item.sizeBytes as number) >= HEAVY_MEDIA_BYTES;
  return durationHeavy || sizeHeavy;
}

export function isHeavyProjectMedia(input: {
  durationMs?: number | null;
  sizeBytes?: number | null;
  sourceBytes?: number | null;
}): boolean {
  const durationMs = input.durationMs ?? 0;
  const sizeBytes = input.sizeBytes ?? input.sourceBytes ?? null;
  const sizeHeavy =
    hasUnknownMediaSize(sizeBytes) || (sizeBytes as number) >= HEAVY_MEDIA_BYTES;
  return durationMs > HEAVY_PREVIEW_DURATION_MS || sizeHeavy;
}

const DIRECT_H264_AUDIO = new Set(["", "aac", "mp3", "opus", "vorbis"]);

/**
 * Browser-compatible H.264 sources can play via loopback `/v/` without a
 * re-encoded preview window (DF-87). Still refuse multi-hour / ≥8GB giants.
 */
export function canDirectH264LoopbackPlayback(input: {
  videoCodec?: string | null;
  audioCodec?: string | null;
  durationMs?: number | null;
  sizeBytes?: number | null;
}): boolean {
  const video = (input.videoCodec ?? "").trim().toLowerCase();
  if (video !== "h264" && video !== "avc1") return false;
  const audio = (input.audioCodec ?? "").trim().toLowerCase();
  if (!DIRECT_H264_AUDIO.has(audio)) return false;
  const durationMs = input.durationMs ?? 0;
  if (durationMs <= 0 || durationMs > HEAVY_PREVIEW_DURATION_MS) return false;
  const sizeBytes = input.sizeBytes;
  if (sizeBytes != null && Number.isFinite(sizeBytes) && sizeBytes >= HEAVY_MEDIA_BYTES) {
    return false;
  }
  return true;
}

export interface ClipRange {
  startSec: number;
  endSec: number;
}

export interface ResolvedClipPlayback {
  /** Inclusive clip window in the media file's timeline. */
  range: ClipRange;
  /** True when the creator is viewing an untrimmed source recording. */
  isSourceView: boolean;
  /** Label for UI duration chips. */
  durationSec: number;
  versionId: string | null;
}

function clampRange(startSec: number, endSec: number): ClipRange {
  const start = Number.isFinite(startSec) ? Math.max(0, startSec) : 0;
  const end = Number.isFinite(endSec) ? Math.max(start + 0.1, endSec) : start + 0.1;
  return { startSec: start, endSec: end };
}

/**
 * Single clip playback contract for AI Highlights, Approvals, All Videos,
 * Media Library folders, and highlight-origin editor previews.
 */
export function resolveClipPlayback(
  item: LibraryItem,
  options: {
    versionId?: string | null;
    useApprovedRange?: boolean;
    /** Explicitly request the full source recording view. */
    forceSourceView?: boolean;
  } = {},
): ResolvedClipPlayback {
  if (options.forceSourceView) {
    const durationSec = item.durationMs && item.durationMs > 0
      ? item.durationMs / 1000
      : Math.max(0.1, (item.encounter?.endSec ?? 0.1) - (item.encounter?.startSec ?? 0));
    return {
      range: clampRange(0, durationSec),
      isSourceView: true,
      durationSec,
      versionId: null,
    };
  }

  const encounter = item.encounter;
  if (encounter) {
    const versions = encounter.editorial?.versions ?? [];
    const versionId = options.versionId && options.versionId !== "evidence"
      ? options.versionId
      : null;
    const approved = options.useApprovedRange ? item.encounterDecision?.bounds : undefined;
    const version = versionId
      ? versions.find((entry) => entry.id === versionId)
      : undefined;
    const evidence = options.versionId === "evidence" ? encounter : undefined;
    const fallback: EncounterBounds = approved
      ?? item.encounterBounds
      ?? { startSec: encounter.startSec, endSec: encounter.endSec };
    const chosen = evidence ?? version ?? fallback;
    const range = clampRange(chosen.startSec, chosen.endSec);
    return {
      range,
      isSourceView: false,
      durationSec: range.endSec - range.startSec,
      versionId: version?.id ?? (options.versionId === "evidence" ? "evidence" : item.encounterDecision?.version ?? null),
    };
  }

  // Rendered exports / trimmed assets: the file itself is the selected clip.
  if (item.kind === "export" || item.kind === "clip") {
    const durationSec = item.durationMs && item.durationMs > 0
      ? item.durationMs / 1000
      : 0.1;
    return {
      range: clampRange(0, durationSec),
      isSourceView: false,
      durationSec,
      versionId: null,
    };
  }

  // Original recordings and other full-file media.
  const durationSec = item.durationMs && item.durationMs > 0
    ? item.durationMs / 1000
    : 0.1;
  return {
    range: clampRange(0, durationSec),
    isSourceView: true,
    durationSec,
    versionId: null,
  };
}

export function formatClipDurationLabel(durationSec: number): string {
  return `${durationSec.toFixed(1)} seconds`;
}
