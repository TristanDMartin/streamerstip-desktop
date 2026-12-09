import { describe, expect, it } from "vitest";

import {
  aggregateProgress,
  buildStagesFromJobs,
  activityStatusLabel,
  computeElapsedMs,
  estimateEtaMs,
  groupActiveProjects,
  isMediaFoundationJobSet,
  leadActiveJob,
  summarizeProjectJobs,
} from "./processingStages";
import type { Job, JobListItem } from "../types";

describe("processingStages", () => {
  it("maps probe jobs to preparing and transcript to story", () => {
    const stages = buildStagesFromJobs([
      { type: "probe_media", state: "completed" },
      { type: "create_thumbnail", state: "completed" },
      { type: "transcribe_media", state: "running" },
    ]);
    expect(stages.find((stage) => stage.id === "preparing")?.status).toBe("complete");
    expect(stages.find((stage) => stage.id === "story")?.status).toBe("active");
  });

  it("returns null progress when no measurable active jobs", () => {
    expect(aggregateProgress([{ progress: 0, state: "queued" }])).toBeNull();
  });

  it("averages measurable active progress", () => {
    expect(
      aggregateProgress([
        { progress: 0.4, state: "running" },
        { progress: 0.6, state: "running" },
      ]),
    ).toBe(50);
  });

  it("summarizes workspace jobs without inventing completion", () => {
    const jobs: JobListItem[] = [
      {
        jobId: "1",
        projectId: "p1",
        projectName: "Clip",
        jobType: "probe_media",
        state: "running",
        progress: 0.25,
        error: null,
        message: "Probing",
      },
    ];
    const summary = summarizeProjectJobs("p1", "Clip", "Clip.mp4", jobs);
    expect(summary.percent).toBe(25);
    expect(summary.statusLabel).toBe("Reading media metadata");
    expect(activityStatusLabel(jobs)).toBe("Reading media metadata");
    expect(summary.etaMs).toBeNull();
  });

  it("computes elapsed from verified start times and ETA only when reliable", () => {
    const now = Date.parse("2026-12-05T20:00:00.000Z");
    const elapsed = computeElapsedMs(
      [
        {
          state: "running",
          startedAt: "2026-12-05T19:59:00.000Z",
          createdAt: "2026-12-05T19:58:00.000Z",
        },
      ],
      now,
    );
    expect(elapsed).toBe(60_000);
    expect(estimateEtaMs(0.02, 60_000)).toBeNull();
    expect(estimateEtaMs(0.5, 10_000)).toBeNull();
    expect(estimateEtaMs(0.5, 60_000)).toBe(60_000);
  });

  it("marks recovery tone for waiting_for_user without fake percent", () => {
    const jobs: JobListItem[] = [
      {
        jobId: "1",
        projectId: "p1",
        projectName: "Clip",
        jobType: "transcribe_media",
        state: "waiting_for_user",
        progress: 0,
        error: null,
        message: "Paused after unexpected stop",
      },
    ];
    const detail: Job[] = [
      {
        jobId: "1",
        projectId: "p1",
        type: "transcribe_media",
        agent: "desktop",
        state: "waiting_for_user",
        progress: 0,
        dependencies: [],
        createdAt: "2026-12-05T19:00:00.000Z",
        startedAt: "2026-12-05T19:01:00.000Z",
        completedAt: null,
        error: null,
        mediaId: "m1",
        message: "Paused after unexpected stop",
        subjectId: "",
        explanation: "",
      },
    ];
    const summary = summarizeProjectJobs("p1", "Clip", "Clip.mp4", jobs, detail);
    expect(summary.tone).toBe("recovery");
    expect(summary.percent).toBeNull();
    expect(summary.statusLabel).toBe("Recovery — waiting for you");
  });

  it("prefers preferred project over stale failed jobs from another import", () => {
    const jobs: JobListItem[] = [
      {
        jobId: "old-fail",
        projectId: "huge",
        projectName: "2026-10-15 22-00-21",
        jobType: "create_preview_window",
        state: "failed",
        progress: 0,
        error: "unknown action create_preview_window",
        message: "failed",
      },
      {
        jobId: "fp10-run",
        projectId: "fp10",
        projectName: "fp10-10m-gameplay-commentary",
        jobType: "probe_media",
        state: "running",
        progress: 0.4,
        error: null,
        message: "Probing",
      },
    ];
    expect(leadActiveJob(jobs)?.projectId).toBe("fp10");
    expect(leadActiveJob(jobs, "fp10")?.projectId).toBe("fp10");
    expect(leadActiveJob(jobs, "fp10")?.jobType).toBe("probe_media");
  });

  it("never treats failed or cancelled jobs as Activity-active or lead (ED-031)", () => {
    const jobs: JobListItem[] = [
      {
        jobId: "old-fail",
        projectId: "huge",
        projectName: "2026-10-15 22-00-21",
        jobType: "create_preview_window",
        state: "failed",
        progress: 0,
        error: "unknown action create_preview_window",
        message: "failed",
      },
      {
        jobId: "old-cancel",
        projectId: "huge",
        projectName: "2026-10-15 22-00-21",
        jobType: "create_preview_window",
        state: "cancelled",
        progress: 0,
        error: null,
        message: "Cancelled — forbidden oversized recording; do not retry.",
      },
    ];
    expect(groupActiveProjects(jobs)).toEqual([]);
    expect(leadActiveJob(jobs)).toBeNull();
    expect(leadActiveJob(jobs, "huge")).toBeNull();
    const summary = summarizeProjectJobs("huge", "2026-10-15 22-00-21", "x.mp4", jobs);
    expect(summary.active).toBe(false);
  });

  it("treats media-only foundation jobs as editor-ready, not highlights", () => {
    expect(
      isMediaFoundationJobSet([
        { jobType: "probe_media" },
        { jobType: "create_thumbnail" },
        { jobType: "create_preview_window" },
      ]),
    ).toBe(true);
    expect(
      isMediaFoundationJobSet([
        { jobType: "probe_media" },
        { jobType: "scout_moments" },
      ]),
    ).toBe(false);
  });

  it("keeps preview separate from media-only import", () => {
    const stages = buildStagesFromJobs([
      { type: "probe_media", state: "completed" },
      { type: "create_thumbnail", state: "completed" },
      { type: "create_preview_window", state: "running" },
    ]);
    expect(stages.find((stage) => stage.id === "preparing")?.status).toBe("complete");
    expect(stages.find((stage) => stage.id === "preview")?.status).toBe("active");
  });

  it("labels completed media-only import as editor ready", () => {
    const jobs: JobListItem[] = [
      {
        jobId: "1",
        projectId: "p1",
        projectName: "Clip",
        jobType: "probe_media",
        state: "completed",
        progress: 1,
        error: null,
        message: "",
      },
      {
        jobId: "2",
        projectId: "p1",
        projectName: "Clip",
        jobType: "create_thumbnail",
        state: "completed",
        progress: 1,
        error: null,
        message: "",
      },
    ];
    expect(activityStatusLabel(jobs)).toBe("Editor ready");
  });
});
