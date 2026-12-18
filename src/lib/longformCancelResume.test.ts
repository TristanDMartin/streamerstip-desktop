import { describe, expect, it } from "vitest";
import {
  cancelledCanonicalIsResumable,
  formatCancelledResumeProgress,
  formatResumeAnalysisLabel,
  isCrashExitReason,
  isUserCancelledExitReason,
  nextResumeWindowIndex,
} from "./longformCancelResume";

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
        progress: {
          lastCompletedIndex: 7,
          windowCount: 42,
          status: "cancelled",
          exitReason: "user-cancelled",
        },
      }),
    ).toBe(true);
    expect(nextResumeWindowIndex(7)).toBe(8);
  });

  it("refuses ED-031 forbidden oversized cancel", () => {
    expect(
      cancelledCanonicalIsResumable({
        job: {
          type: "canonical_vod_job",
          state: "cancelled",
          message: "Cancelled — forbidden oversized recording; do not retry.",
        },
        progress: {
          lastCompletedIndex: 7,
          windowCount: 42,
          status: "cancelled",
          exitReason: "user-cancelled",
        },
      }),
    ).toBe(false);
  });

  it("formats completed / remaining / next window for UI", () => {
    const label = formatCancelledResumeProgress({
      lastCompletedIndex: 7,
      windowCount: 42,
      status: "cancelled",
      exitReason: "user-cancelled",
    });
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
