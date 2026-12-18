import { describe, expect, it } from "vitest";
import {
  readinessAllowsAiRequest,
  resolveRecordingPlaybackReadiness,
  sourceValidatedAllowsFindAi,
} from "./recordingPlaybackReadiness";

const verified = { verified: true, failed: false, preparing: false };
const unverified = { verified: false, failed: false, preparing: false };

describe("recordingPlaybackReadiness", () => {
  it("does not mark playback available when probe succeeded but video is unverified", () => {
    const readiness = resolveRecordingPlaybackReadiness({
      hasMedia: true,
      probeComplete: true,
      importPreparing: false,
      previewPreparing: false,
      heavyOffline: false,
      compatibleState: "ready",
      element: unverified,
    });
    expect(readiness).toBe("preparing_playback");
  });

  it("marks playback available only after the element verifies frames", () => {
    const readiness = resolveRecordingPlaybackReadiness({
      hasMedia: true,
      probeComplete: true,
      importPreparing: false,
      previewPreparing: false,
      heavyOffline: false,
      compatibleState: "ready",
      element: verified,
    });
    expect(readiness).toBe("playback_available");
    expect(readinessAllowsAiRequest(readiness)).toBe(true);
  });

  it("prefers playback_failed when the element reports failure", () => {
    const readiness = resolveRecordingPlaybackReadiness({
      hasMedia: true,
      probeComplete: true,
      importPreparing: false,
      previewPreparing: false,
      heavyOffline: false,
      compatibleState: "ready",
      element: { verified: false, failed: true, preparing: false },
    });
    expect(readiness).toBe("playback_failed");
  });

  it("allows Find AI after source validation even while playback is still preparing", () => {
    expect(
      sourceValidatedAllowsFindAi({
        probeComplete: true,
        importPreparing: false,
      }),
    ).toBe(true);
    expect(readinessAllowsAiRequest("preparing_playback")).toBe(false);
    expect(
      sourceValidatedAllowsFindAi({
        probeComplete: true,
        importPreparing: true,
      }),
    ).toBe(false);
    expect(
      sourceValidatedAllowsFindAi({
        probeComplete: false,
        importPreparing: false,
      }),
    ).toBe(false);
    expect(
      sourceValidatedAllowsFindAi({
        probeComplete: true,
        importPreparing: false,
        analysisUnavailable: true,
      }),
    ).toBe(false);
  });
});