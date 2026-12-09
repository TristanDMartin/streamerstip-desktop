import type { JobState } from "../types";

const MEDIA_ONLY_JOB_TYPES = new Set(["probe_media", "create_thumbnail"]);

export function isMediaOnlyImportJobType(type: string): boolean {
  return MEDIA_ONLY_JOB_TYPES.has(type);
}

export function isMediaOnlyImportJobSet(
  jobs: ReadonlyArray<{ type: string }>,
): boolean {
  return jobs.length > 0 && jobs.every((job) => isMediaOnlyImportJobType(job.type));
}

export function isOpenImportJobState(state: JobState): boolean {
  return state !== "completed" && state !== "failed" && state !== "cancelled";
}
