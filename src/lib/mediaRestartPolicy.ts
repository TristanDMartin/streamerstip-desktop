import { HEAVY_MEDIA_BYTES } from "./clipPlayback";

/** Sticky cancel / refuse copy — must never offer Retry / Resume / preview restart. */
const FORBIDDEN_RESTART_MARKERS = [
  "do not retry",
  "forbidden oversized",
  "too large to retry",
  "too large to resume",
  "will not reopen or process",
] as const;

export function jobForbidsRestart(job: {
  state?: string | null;
  message?: string | null;
  error?: string | null;
}): boolean {
  const text = `${job.message ?? ""} ${job.error ?? ""}`.toLowerCase();
  return FORBIDDEN_RESTART_MARKERS.some((marker) => text.includes(marker));
}

export function mediaForbidsProcessingRestart(
  jobs: Array<{
    mediaId?: string | null;
    state?: string | null;
    message?: string | null;
    error?: string | null;
  }>,
  mediaId?: string | null,
): boolean {
  return jobs.some(
    (job) =>
      (!mediaId || !job.mediaId || job.mediaId === mediaId) && jobForbidsRestart(job),
  );
}

export function mediaBytesForbidJobRestart(
  sourceBytes?: number | null,
  sizeBytes?: number | null,
): boolean {
  const bytes = sourceBytes ?? sizeBytes ?? null;
  return bytes != null && Number.isFinite(bytes) && bytes >= HEAVY_MEDIA_BYTES;
}

/**
 * Job Retry / Resume / full-proxy / analysis restart must stay off when sticky
 * cancel copy is present or the source is >=8GB. Bounded preview windows for
 * heavy media remain allowed unless sticky-forbidden (see mediaForbidsProcessingRestart).
 */
export function projectMediaForbidsRestart(input: {
  sourceBytes?: number | null;
  sizeBytes?: number | null;
  jobs?: Array<{
    mediaId?: string | null;
    state?: string | null;
    message?: string | null;
    error?: string | null;
  }>;
  mediaId?: string | null;
}): boolean {
  if (mediaForbidsProcessingRestart(input.jobs ?? [], input.mediaId)) {
    return true;
  }
  return mediaBytesForbidJobRestart(input.sourceBytes, input.sizeBytes);
}
