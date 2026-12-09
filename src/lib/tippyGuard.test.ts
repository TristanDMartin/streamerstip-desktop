import assert from "node:assert/strict";
import { describe, expect, it } from "vitest";

import {
  buildEmergencyPauseState,
  createGuardState,
  emptyHostReading,
  humanizeGuardReasons,
  protectionBanner,
  stepTippyGuard,
  TIPPY_GUARD_EMERGENCY_TITLE,
} from "./tippyGuard";
import { shouldRearmEmergencyStop, snapshotFromBackend } from "./useTippyGuard";
import { CRITICAL_PRESSURE } from "../obs/resourceProfile";
import type { BackendGuardSnapshot } from "../api";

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
    expect(stepped.snapshot.backendGuardActive).toBe(false);
    expect(stepped.snapshot.protectionSource).toBe("fallback");
    expect(stepped.snapshot.canResumeSafeMode).toBe(false);
    expect(stepped.snapshot.readings.filter((reading) => reading.label !== "OBS").every((reading) => !reading.measured)).toBe(true);
    expect(stepped.snapshot.pressureLevel).not.toBe("crash_recovery");
    expect(stepped.snapshot.pressureLevel).not.toBe("critical");
    expect(stepped.decision.criticalPressure).toBe(false);
    expect(stepped.snapshot.emergencyActive).toBe(false);
  });

  it("never claims full protection while only fallback telemetry is active", () => {
    const stepped = stepTippyGuard({
      state: createGuardState(),
      host: {
        cpuPercent: 20,
        memoryPercent: 40,
        gpuUtilPercent: 10,
        vramTotalMb: 8192,
        vramUsedMb: 1024,
        encoderUtilPercent: 5,
      },
      obs: null,
      requestedProfile: "balanced",
      atMs: 2_000,
    });
    expect(stepped.snapshot.backendGuardActive).toBe(false);
    expect(protectionBanner(stepped.snapshot)).toContain("fully protected");
    expect(protectionBanner(stepped.snapshot)).toContain("Telemetry only");
    expect(stepped.snapshot.statusMessage).toContain("not full protection");
    expect(stepped.snapshot.canResumeSafeMode).toBe(false);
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
    expect(emergency.workersTerminated).toBeNull();
    expect(emergency.checkpointExists).toBeNull();
    expect(emergency.protectionSource).toBe("fallback");
    expect(emergency.issue).toContain("not full protection");
  });

  it("maps backend Guard snapshots as active protection with recovery fields", () => {
    const remote: BackendGuardSnapshot = {
      schemaVersion: 1,
      policy: "tippy.guard.v1",
      profile: "streaming_safe",
      level: "crash_recovery",
      crashRecovery: true,
      emergencyActive: true,
      processingAllowed: false,
      intensiveBlocked: true,
      restartLoopBlocked: false,
      uncleanExitCount: 1,
      lastIssue: "Tippy restarted after an unexpected stop. Intensive work stays paused.",
      lastHeartbeatAt: "2026-12-05T21:00:00.000Z",
      message: "Tippy restarted after an unexpected stop. Intensive work stays paused.",
    };
    const mapped = snapshotFromBackend(remote);
    expect(mapped.backendGuardActive).toBe(true);
    expect(mapped.protectionSource).toBe("backend");
    expect(mapped.crashRecovery).toBe(true);
    expect(mapped.emergencyActive).toBe(true);
    expect(mapped.canResumeSafeMode).toBe(true);
    const emergency = buildEmergencyPauseState({
      snapshot: mapped,
      processingStopped: true,
      workersTerminated: true,
      issue: remote.lastIssue,
    });
    expect(emergency.visible).toBe(true);
    expect(emergency.canResumeSafeMode).toBe(true);
    expect(emergency.processingStopped).toBe(true);
    expect(emergency.workersTerminated).toBe(true);
    expect(emergency.recoveryState).toContain("Crash recovery");
    expect(protectionBanner(mapped)).toContain("unexpected stop");
  });

  it("does not re-arm emergency stop after Keep Paused", () => {
    const paused: BackendGuardSnapshot = {
      schemaVersion: 1,
      policy: "tippy.guard.v1",
      profile: "automatic",
      level: "crash_recovery",
      crashRecovery: true,
      emergencyActive: false,
      processingAllowed: false,
      intensiveBlocked: true,
      restartLoopBlocked: false,
      uncleanExitCount: 1,
      lastIssue: "Tippy Guard emergency stop — critical_memory.",
      lastHeartbeatAt: "2026-12-08T22:00:00.000Z",
      message: "Paused. Intensive work stays blocked; you can keep using Tippy.",
    };
    expect(shouldRearmEmergencyStop(paused, true)).toBe(false);
    expect(shouldRearmEmergencyStop({ ...paused, emergencyActive: true }, true)).toBe(
      false,
    );
    expect(shouldRearmEmergencyStop(null, true)).toBe(true);
    expect(
      shouldRearmEmergencyStop(
        {
          ...paused,
          crashRecovery: false,
          intensiveBlocked: false,
          emergencyActive: false,
        },
        true,
      ),
    ).toBe(true);
    expect(shouldRearmEmergencyStop(paused, false)).toBe(false);
    expect(
      shouldRearmEmergencyStop(
        {
          ...paused,
          crashRecovery: false,
          intensiveBlocked: false,
          emergencyActive: false,
          telemetryHealth: "unavailable",
        },
        true,
      ),
    ).toBe(false);
  });

  it("hides emergency popup after Keep Paused while crash recovery stays blocked", () => {
    const remote: BackendGuardSnapshot = {
      schemaVersion: 1,
      policy: "tippy.guard.v1",
      profile: "streaming_safe",
      level: "crash_recovery",
      crashRecovery: true,
      emergencyActive: false,
      processingAllowed: false,
      intensiveBlocked: true,
      restartLoopBlocked: false,
      uncleanExitCount: 1,
      lastIssue: "Tippy restarted after an unexpected stop. Intensive work stays paused.",
      lastHeartbeatAt: "2026-12-05T21:00:00.000Z",
      message: "Tippy restarted after an unexpected stop. Intensive work stays paused.",
    };
    const mapped = snapshotFromBackend(remote);
    const emergency = buildEmergencyPauseState({ snapshot: mapped });
    expect(emergency.visible).toBe(false);
    expect(mapped.intensiveBlocked).toBe(true);
    expect(mapped.crashRecovery).toBe(true);
    expect(protectionBanner(mapped)).toContain("unexpected stop");
  });

  it("humanizes guard reasons without inventing success", () => {
    assert.equal(
      humanizeGuardReasons(["critical_vram", "not_measured"]),
      "GPU memory critically low · Host metrics not measured yet",
    );
  });

  it("maps backend safety surface and keeps unverified values unmeasured", () => {
    const remote: BackendGuardSnapshot = {
      schemaVersion: 1,
      policy: "tippy.guard.v1",
      profile: "streaming_safe",
      level: "high",
      crashRecovery: false,
      emergencyActive: false,
      processingAllowed: false,
      intensiveBlocked: true,
      restartLoopBlocked: false,
      uncleanExitCount: 0,
      lastIssue: "Tippy Guard paused intensive work — host telemetry unavailable or invalid (fail closed).",
      lastHeartbeatAt: "2026-12-06T22:00:00.000Z",
      message: "Tippy Guard paused intensive work — host telemetry unavailable or invalid (fail closed).",
      telemetryHealth: "unavailable",
      containmentStatus: "unverified",
      containmentVerified: false,
      activeAiProvider: null,
      processingStage: null,
      analysisWindowsCompleted: null,
      analysisWindowsTotal: null,
      lastVerifiedCheckpoint: null,
      workerMemoryMb: null,
    };
    const mapped = snapshotFromBackend(remote);
    expect(mapped.intensiveBlocked).toBe(true);
    expect(mapped.telemetryHealth).toBe("unavailable");
    expect(mapped.containmentVerified).toBe(false);
    const telem = mapped.readings.find((r) => r.label === "Telemetry");
    const contain = mapped.readings.find((r) => r.label === "Containment");
    const provider = mapped.readings.find((r) => r.label === "AI provider");
    expect(telem?.measured).toBe(false);
    expect(contain?.measured).toBe(false);
    expect(provider?.measured).toBe(false);
    expect(provider?.value).toBeNull();
  });
});
