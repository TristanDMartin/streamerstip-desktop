import { describe, expect, it } from "vitest";

import {
  aggregateProgress,
  buildStagesFromJobs,
  activityStatusLabel,
  summarizeProjectJobs,
} from "./processingStages";
import type { JobListItem } from "../types";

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
    expect(summary.statusLabel).toBe("Checking recording");
    expect(activityStatusLabel(jobs)).toBe("Checking recording");
  });
});
