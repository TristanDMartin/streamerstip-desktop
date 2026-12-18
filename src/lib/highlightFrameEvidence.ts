import type { HighlightIdentityEvidence } from "./highlightIdentity";

export const IDENTITY_SAMPLE_STEP_MS = 1000;
export const IDENTITY_SAMPLE_MIN = 5;
export const IDENTITY_SAMPLE_MAX = 12;

export const RANGE_EVIDENCE_PREFIX = "tippy-range-evidence:";
const HASH_WIDTH = 8;
const HASH_HEIGHT = 8;
const AUDIO_BUCKETS = 16;
const AUDIO_SIGNAL = 0.02;

const memoryEvidence = new Map<string, HighlightIdentityEvidence>();

export function rangeEvidenceKey(
  mediaId: string,
  startMs: number,
  endMs: number,
): string {
  return `${mediaId}:${startMs}:${endMs}`;
}

export function rangeSampleTimesMs(startMs: number, endMs: number): number[] {
  const start = Math.max(0, startMs);
  const end = Math.max(start + 200, endMs);
  const span = end - start;
  const count = Math.min(
    IDENTITY_SAMPLE_MAX,
    Math.max(IDENTITY_SAMPLE_MIN, Math.round(span / IDENTITY_SAMPLE_STEP_MS)),
  );
  return Array.from({ length: count }, (_, index) =>
    Math.round(start + (span * (index + 0.5)) / count),
  );
}

export function rangeSampleTimesSec(startSec: number, endSec: number): number[] {
  return rangeSampleTimesMs(
    Math.round(startSec * 1000),
    Math.round(endSec * 1000),
  ).map((value) => value / 1000);
}

export function perceptualHash(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): string {
  if (width < 2 || height < 2 || pixels.length < width * height * 4) {
    return "";
  }
  const cells: number[] = [];
  let total = 0;
  for (let row = 0; row < HASH_HEIGHT; row += 1) {
    for (let col = 0; col < HASH_WIDTH; col += 1) {
      const x = Math.min(width - 1, Math.floor(((col + 0.5) * width) / HASH_WIDTH));
      const y = Math.min(height - 1, Math.floor(((row + 0.5) * height) / HASH_HEIGHT));
      const index = (y * width + x) * 4;
      const luminance =
        0.2126 * pixels[index]! +
        0.7152 * pixels[index + 1]! +
        0.0722 * pixels[index + 2]!;
      cells.push(luminance);
      total += luminance;
    }
  }
  const mean = total / cells.length;
  let bits = 0n;
  for (const cell of cells) {
    bits = (bits << 1n) | (cell >= mean ? 1n : 0n);
  }
  return bits.toString(16).padStart(16, "0");
}

export function audioSignatureFromWaveform(
  waveform: number[],
  durationMs: number,
  startMs: number,
  endMs: number,
): string | null {
  if (!waveform.length || durationMs <= 0 || endMs <= startMs) {
    return null;
  }
  const start = Math.max(0, Math.floor((startMs / durationMs) * waveform.length));
  const end = Math.min(
    waveform.length,
    Math.max(start + 1, Math.ceil((endMs / durationMs) * waveform.length)),
  );
  const slice = waveform.slice(start, end);
  if (!slice.some((value) => Math.abs(value) >= AUDIO_SIGNAL)) {
    return null;
  }
  const buckets: string[] = [];
  for (let i = 0; i < AUDIO_BUCKETS; i += 1) {
    const from = Math.floor((i * slice.length) / AUDIO_BUCKETS);
    const to = Math.max(from + 1, Math.floor(((i + 1) * slice.length) / AUDIO_BUCKETS));
    const window = slice.slice(from, to);
    const peak = window.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
    buckets.push(String(Math.min(9, Math.round(peak * 9))));
  }
  return buckets.join("");
}

export function readRangeEvidence(
  key: string,
  storage: Pick<Storage, "getItem"> = sessionStorage,
): HighlightIdentityEvidence | null {
  const cached = memoryEvidence.get(key);
  if (cached) {
    return cached;
  }
  try {
    const raw = storage.getItem(`${RANGE_EVIDENCE_PREFIX}${key}`);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as HighlightIdentityEvidence;
    if (!parsed.frameHashes?.length && !parsed.audioSignature) {
      return null;
    }
    memoryEvidence.set(key, parsed);
    return parsed;
  } catch {
    return null;
  }
}

export function writeRangeEvidence(
  key: string,
  evidence: HighlightIdentityEvidence,
  storage: Pick<Storage, "setItem"> = sessionStorage,
): void {
  memoryEvidence.set(key, evidence);
  try {
    storage.setItem(`${RANGE_EVIDENCE_PREFIX}${key}`, JSON.stringify(evidence));
  } catch {
    // Session cache is best-effort; identity still uses in-memory hashes.
  }
}

export function collectProjectRangeEvidence(
  ranges: Array<{ mediaId: string; startMs: number; endMs: number }>,
): Record<string, HighlightIdentityEvidence> {
  const collected: Record<string, HighlightIdentityEvidence> = {};
  for (const range of ranges) {
    const key = rangeEvidenceKey(range.mediaId, range.startMs, range.endMs);
    const evidence = readRangeEvidence(key);
    if (evidence) {
      collected[key] = evidence;
    }
  }
  return collected;
}

export function clearRangeEvidenceCache(): void {
  memoryEvidence.clear();
}
