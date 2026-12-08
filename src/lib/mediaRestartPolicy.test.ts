import { describe, expect, it } from "vitest";

import {
  jobForbidsRestart,
  mediaForbidsProcessingRestart,
  projectMediaForbidsRestart,
} from "./mediaRestartPolicy";

describe("mediaRestartPolicy", () => {
  it("flags forbidden oversized cancel copy as do-not-restart", () => {
    expect(
      jobForbidsRestart({
        state: "cancelled",
        message: "Cancelled — forbidden oversized recording; do not retry.",
      }),
    ).toBe(true);
  });

  it("does not flag ordinary failed jobs", () => {
    expect(
      jobForbidsRestart({
        state: "failed",
        message: "ffprobe failed",
        error: "exit 1",
      }),
    ).toBe(false);
  });

  it("scopes media restart forbid to matching mediaId", () => {
    const jobs = [
      {
        mediaId: "media_heavy",
        state: "cancelled",
        message: "Cancelled — forbidden oversized recording; do not retry.",
      },
      {
        mediaId: "media_ok",
        state: "failed",
        message: "transient",
      },
    ];
    expect(mediaForbidsProcessingRestart(jobs, "media_heavy")).toBe(true);
    expect(mediaForbidsProcessingRestart(jobs, "media_ok")).toBe(false);
  });

  it("forbids restart for >=8GB source bytes even without cancel copy", () => {
    expect(
      projectMediaForbidsRestart({
        sourceBytes: 39_958_540_642,
        durationMs: 7_609_115,
        jobs: [],
      }),
    ).toBe(true);
  });

  it("allows restart for fp10-class media without forbid markers", () => {
    expect(
      projectMediaForbidsRestart({
        sourceBytes: 2_642_027_471,
        durationMs: 600_000,
        jobs: [{ mediaId: "m1", state: "failed", message: "preview window failed" }],
        mediaId: "m1",
      }),
    ).toBe(false);
  });
});
