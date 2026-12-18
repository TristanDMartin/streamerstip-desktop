import { describe, expect, it } from "vitest";

import {
  aggregateProgress,
  buildStagesFromJobs,
  activityStatusLabel,
  canContinueInBackground,
  computeElapsedMs,
  estimateEtaMs,
  groupActiveProjects,
  isMediaFoundationJobSet,
  leadActiveJob,
  processingHeadline,
  processingStatusBadge,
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
    expect(summary.statusLabel).toBe("Preparing recording");
    expect(activityStatusLabel(jobs)).toBe("Preparing recording");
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
    expect(summary.statusLabel).toBe("Paused");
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

  it("uses creator processing labels without engineering phrasing", () => {
    expect(processingHeadline("queued")).toBe("Preparing recording");
    expect(processingHeadline("running")).toBe("Finding highlights");
    expect(processingHeadline("complete")).toBe("Ready to review");
    expect(processingHeadline("paused")).toBe("Paused");
    expect(processingHeadline("cancelled")).toBe("Cancelled");
    expect(processingHeadline("failed")).toBe("Failed and recoverable");
    expect(
      activityStatusLabel([
        {
          jobId: "1",
          projectId: "p1",
          projectName: "Clip",
          jobType: "create_proxy",
          state: "running",
          progress: 0.4,
          error: null,
          message: "",
        },
      ]),
    ).toBe("Preparing previews");
  });

  it("treats cancelled never-started stages as cancelled, not failed", () => {
    const stages = buildStagesFromJobs([
      { type: "probe_media", state: "completed", startedAt: "t0" },
      { type: "create_thumbnail", state: "completed", startedAt: "t1" },
      { type: "extract_audio", state: "cancelled", startedAt: "t2" },
      { type: "transcribe_media", state: "cancelled", startedAt: null },
      { type: "scout_moments", state: "cancelled", startedAt: null },
    ]);
    expect(stages.find((stage) => stage.id === "listening")?.status).toBe("cancelled");
    expect(stages.find((stage) => stage.id === "story")?.status).toBe("cancelled");
    expect(stages.find((stage) => stage.id === "moments")?.status).toBe("cancelled");
  });

  it("surfaces Guard refusal as blocked with reason and disables continue-in-background", () => {
    const jobs: JobListItem[] = [
      {
        jobId: "1",
        projectId: "p1",
        projectName: "Clip",
        jobType: "probe_media",
        state: "completed",
        progress: 1,
        error: null,
        message: "Done",
      },
      {
        jobId: "2",
        projectId: "p1",
        projectName: "Clip",
        jobType: "transcribe_media",
        state: "cancelled",
        progress: 0,
        error: null,
        message: "Cancelled — Tippy closed.",
      },
      {
        jobId: "3",
        projectId: "p1",
        projectName: "Clip",
        jobType: "scout_moments",
        state: "cancelled",
        progress: 0,
        error: null,
        message: "Cancelled — Tippy closed.",
      },
    ];
    const detail: Job[] = [
      {
        jobId: "2",
        projectId: "p1",
        type: "transcribe_media",
        agent: "transcript_agent",
        state: "cancelled",
        progress: 0,
        dependencies: [],
        createdAt: "2026-12-06T04:20:08.566Z",
        startedAt: null,
        completedAt: "2026-12-08T06:48:09.270Z",
        error: null,
        mediaId: "m1",
        message: "Cancelled — Tippy closed.",
        subjectId: "",
        explanation: "",
      },
      {
        jobId: "3",
        projectId: "p1",
        type: "scout_moments",
        agent: "moment_scout",
        state: "cancelled",
        progress: 0,
        dependencies: [],
        createdAt: "2026-12-06T04:20:08.566Z",
        startedAt: null,
        completedAt: "2026-12-08T06:48:09.270Z",
        error: null,
        mediaId: "m1",
        message: "Cancelled — Tippy closed.",
        subjectId: "",
        explanation: "",
      },
    ];
    const summary = summarizeProjectJobs("p1", "Clip", "Clip.mp4", jobs, detail, {
      guardBlocked: true,
      guardReason: "desktop_vod_intelligence is off (no Guard session authorization)",
    });
    expect(summary.tone).toBe("blocked");
    expect(summary.blockedByGuard).toBe(true);
    expect(summary.error).toContain("Guard session authorization");
    expect(processingHeadline(summary.tone)).toBe("Blocked by resource protection");
    expect(processingStatusBadge(summary.tone, null)).toBe("Blocked by resource protection");
    expect(canContinueInBackground(summary)).toBe(false);
    expect(summary.stages.find((stage) => stage.id === "story")?.status).toBe("blocked");
  });
});
