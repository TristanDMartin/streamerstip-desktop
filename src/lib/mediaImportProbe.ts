import type { JobState, ProbeInfo } from "../types";
import { jobForbidsRestart } from "./mediaRestartPolicy";
import { isMediaOnlyImportJobType, isOpenImportJobState } from "./mediaOnlyImport";
import { hasPlayableContent, type TimelineClipLike } from "./timelineCompositionPlayback";

export const IMPORT_PROBE_INCOMPLETE =
  "Still reading this video. Playback will start when import finishes.";

type ImportJobLike = {
  mediaId?: string | null;
  type: string;
  state: JobState;
  message?: string | null;
  error?: string | null;
};

export function isMediaProbeIncomplete(
  jobs: ReadonlyArray<ImportJobLike>,
  mediaId: string,
  probe: ProbeInfo | null | undefined,
): boolean {
  if (probe) {
    return false;
  }
  const forMedia = jobs.filter(
    (job) => job.mediaId === mediaId && isMediaOnlyImportJobType(job.type),
  );
  if (
    forMedia.some(
      (job) => job.type === "probe_media" && isOpenImportJobState(job.state),
    )
  ) {
    return true;
  }
  return forMedia.some(
    (job) =>
      job.type === "probe_media" &&
      (job.state === "cancelled" || job.state === "failed") &&
      !jobForbidsRestart(job),
  );
}

/** Cancelled import with null probe must not be treated as a zero-duration playable clip. */
export function cancelledProbeLooksLikeEmptyTimeline(
  jobs: ReadonlyArray<ImportJobLike>,
  mediaId: string,
  probe: ProbeInfo | null | undefined,
  clips: readonly TimelineClipLike[],
): boolean {
  return (
    isMediaProbeIncomplete(jobs, mediaId, probe) && !hasPlayableContent(clips)
  );
}