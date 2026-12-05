import assert from "node:assert/strict";
import { describe, expect, it } from "vitest";

import {
  buildEmergencyPauseState,
  createGuardState,
  emptyHostReading,
  humanizeGuardReasons,
  stepTippyGuard,
  TIPPY_GUARD_EMERGENCY_TITLE,
} from "./tippyGuard";
import { CRITICAL_PRESSURE } from "../obs/resourceProfile";

describe("tippyGuard", () => {
  it("keeps emergency protection always enabled and never fakes readings", () => {
    const stepped = stepTippyGuard({
      state: createGuardState(),
      host: emptyHostReading(),
      obs: null,
      requestedProfile: "automatic",
      atMs: 1_000,
    });
    expect(stepped.snapshot.emergencyProtectionEnabled).toBe(true);
    expect(stepped.snapshot.obsPriority).toBe(true);
    expect(stepped.snapshot.readings.every((reading) => reading.label === "OBS" || !reading.measured || reading.value !== null)).toBe(true);
    expect(stepped.snapshot.readings.filter((reading) => reading.label !== "OBS").every((reading) => !reading.measured)).toBe(true);
  });

  it("shows emergency popup copy only from verified critical pressure", () => {
    const stepped = stepTippyGuard({
      state: createGuardState(),
      host: {
        cpuPercent: CRITICAL_PRESSURE.cpuPercent,
        memoryPercent: CRITICAL_PRESSURE.memoryPercent,
        gpuUtilPercent: 10,
        vramTotalMb: 8192,
        vramUsedMb: 1024,
        encoderUtilPercent: 5,
      },
      obs: null,
      requestedProfile: "balanced",
      atMs: 2_000,
    });
    const emergency = buildEmergencyPauseState({
      snapshot: stepped.snapshot,
      projectName: "Founder VOD",
      stage: "Understanding the story",
      lastVerifiedProgress: 42,
    });
    expect(emergency.visible).toBe(true);
    expect(emergency.title).toBe(TIPPY_GUARD_EMERGENCY_TITLE);
    expect(emergency.canResumeSafeMode).toBe(false);
    expect(emergency.processingStopped).toBeNull();
    expect(emergency.checkpointExists).toBeNull();
    expect(emergency.issue).toContain("CPU critically high");
  });

  it("humanizes guard reasons without inventing success", () => {
    assert.equal(
      humanizeGuardReasons(["critical_vram", "not_measured"]),
      "GPU memory critically low · Host metrics not measured yet",
    );
  });
});
