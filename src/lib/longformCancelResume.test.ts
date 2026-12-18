import { describe, expect, it } from "vitest";
import {
  cancelledCanonicalIsResumable,
  formatCancelledResumeProgress,
  formatResumeAnalysisLabel,
  isCanonicalCheckpointJob,
  isCrashExitReason,
  isUserCancelledExitReason,
  nextResumeWindowIndex,
} from "./longformCancelResume";

const last7 = {
  lastCompletedIndex: 7,
  windowCount: 42,
  status: "cancelled",
  exitReason: "user-cancelled",
};

describe("longformCancelResume", () => {
  it("distinguishes user-cancelled from crash exit reasons", () => {
    expect(isUserCancelledExitReason("user-cancelled")).toBe(true);
    expect(isUserCancelledExitReason("paused")).toBe(false);
    expect(isCrashExitReason(null)).toBe(true);
    expect(isCrashExitReason(undefined)).toBe(true);
    expect(isCrashExitReason("user-cancelled")).toBe(false);
    expect(isCrashExitReason("paused")).toBe(false);
  });

  it("allows Resume for cancelled canonical with completed windows", () => {
    expect(
      cancelledCanonicalIsResumable({
        job: { type: "canonical_vod_job", state: "cancelled", message: "Cancelled" },
        progress: last7,
      }),
    ).toBe(true);
    expect(nextResumeWindowIndex(7)).toBe(8);
  });

  it("allows Resume for a failed job with valid completed windows", () => {
    expect(
      cancelledCanonicalIsResumable({
        job: {
          type: "canonical_vod_job",
          state: "failed",
          error: "canonical session blocked",
        },
        progress: last7,
      }),
    ).toBe(true);
    expect(
      isCanonicalCheckpointJob({
        type: "canonical_vod_job",
        state: "failed",
      }),
    ).toBe(true);
  });

  it("allows Resume after crash or restart when completed windows exist", () => {
    expect(
      cancelledCanonicalIsResumable({
        job: { type: "canonical_vod_job", state: "cancelled", message: "Cancelled — Tippy closed." },
        progress: {
          lastCompletedIndex: 7,
          windowCount: 42,
          status: "running",
          exitReason: null,
        },
      }),
    ).toBe(true);
  });

  it("refuses Resume when the checkpoint has no completed windows", () => {
    expect(
      cancelledCanonicalIsResumable({
        job: { type: "canonical_vod_job", state: "failed" },
        progress: {
          lastCompletedIndex: -1,
          windowCount: 42,
          status: "failed",
        },
      }),
    ).toBe(false);
    expect(
      cancelledCanonicalIsResumable({
        job: { type: "canonical_vod_job", state: "failed" },
        progress: null,
      }),
    ).toBe(false);
  });

  it("refuses ED-031 forbidden oversized cancel", () => {
    expect(
      cancelledCanonicalIsResumable({
        job: {
          type: "canonical_vod_job",
          state: "cancelled",
          message: "Cancelled — forbidden oversized recording; do not retry.",
        },
        progress: last7,
      }),
    ).toBe(false);
  });

  it("formats completed / remaining / next window for UI", () => {
    const label = formatCancelledResumeProgress(last7);
    expect(label).toContain("Windows 0–7 complete");
    expect(label).toContain("8/42");
    expect(label).toContain("34 remaining");
    expect(label).toContain("resume window 8");
    expect(formatResumeAnalysisLabel({
      lastCompletedIndex: 7,
      windowCount: 42,
      status: "cancelled",
    })).toBe("Resume Analysis (window 8)");
  });
});
