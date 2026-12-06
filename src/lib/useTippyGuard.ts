import { useCallback, useEffect, useRef, useState } from "react";

import {
  guardAcknowledgeEmergency,
  guardEmergencyStop,
  guardGetSnapshot,
  guardSetProfile,
  hostResources,
  isBackendGuardSnapshot,
  logResourceDecision,
  onGuardEmergency,
  onGuardKills,
  onGuardSnapshot,
  type BackendGuardSnapshot,
  type ProcessKillResult,
} from "../api";
import {
  buildEmergencyPauseState,
  createGuardState,
  emptyHostReading,
  isResourceProfile,
  loadGuardProfile,
  saveGuardProfile,
  stepTippyGuard,
  type EmergencyPauseState,
  type GuardPressureLevel,
  type ResourceProfile,
  type TippyGuardSnapshot,
} from "./tippyGuard";
import type { JobListItem, Project } from "../types";
import { leadActiveJob, summarizeProjectJobs } from "./processingStages";

function levelFromBackend(level: string): GuardPressureLevel {
  switch (level) {
    case "elevated":
    case "high":
    case "critical":
    case "crash_recovery":
      return level;
    default:
      return "normal";
  }
}

export function snapshotFromBackend(
  remote: BackendGuardSnapshot,
  readingsHost?: TippyGuardSnapshot["readings"],
): TippyGuardSnapshot {
  const profile = isResourceProfile(remote.profile) ? remote.profile : "automatic";
  const pressureLevel = levelFromBackend(remote.level);
  return {
    policy: "tippy.guard.v1",
    requestedProfile: profile,
    effectiveProfile: profile,
    emergencyProtectionEnabled: true,
    backendGuardActive: true,
    protectionSource: "backend",
    obsPriority: true,
    pressureLevel,
    suspendProcessing: !remote.processingAllowed || remote.intensiveBlocked,
    criticalPressure: remote.emergencyActive || pressureLevel === "critical",
    intensiveBlocked: remote.intensiveBlocked,
    crashRecovery: remote.crashRecovery,
    restartLoopBlocked: remote.restartLoopBlocked,
    uncleanExitCount: remote.uncleanExitCount,
    reasons: remote.lastIssue ? [remote.lastIssue] : remote.message ? [remote.message] : [],
    readings: readingsHost ?? [
      { label: "CPU", value: null, measured: false },
      { label: "Memory", value: null, measured: false },
      { label: "GPU", value: null, measured: false },
      { label: "VRAM free", value: null, measured: false },
      { label: "OBS", value: null, measured: false },
    ],
    sampleAtMs: Date.parse(remote.lastHeartbeatAt) || Date.now(),
    canResumeSafeMode:
      remote.processingAllowed &&
      !remote.emergencyActive &&
      !remote.crashRecovery &&
      !remote.restartLoopBlocked,
    statusMessage: remote.message || remote.lastIssue || "Backend Tippy Guard is active.",
  };
}

function summarizeKills(kills: ProcessKillResult[]): {
  processingStopped: boolean | null;
  workersTerminated: boolean | null;
} {
  if (kills.length === 0) {
    // Backend reported an emergency stop with no live sidecar workers.
    return { processingStopped: true, workersTerminated: true };
  }
  const allDead = kills.every((kill) => kill.verifiedDead);
  const anyRequested = kills.some((kill) => kill.requested);
  return {
    processingStopped: allDead ? true : anyRequested ? false : null,
    workersTerminated: allDead ? true : false,
  };
}

export function useTippyGuard(input: {
  jobs: JobListItem[];
  project: Project | null;
  dismissed?: boolean;
}) {
  const [profile, setProfileState] = useState<ResourceProfile>(() => loadGuardProfile());
  const [snapshot, setSnapshot] = useState<TippyGuardSnapshot | null>(null);
  const [backendEmergency, setBackendEmergency] = useState<BackendGuardSnapshot | null>(null);
  const [killSummary, setKillSummary] = useState<{
    processingStopped: boolean | null;
    workersTerminated: boolean | null;
  }>({ processingStopped: null, workersTerminated: null });
  const [emergencyDismissed, setEmergencyDismissed] = useState(false);
  const stateRef = useRef(createGuardState());
  const readingsRef = useRef<TippyGuardSnapshot["readings"] | null>(null);

  const applyBackend = useCallback((remote: BackendGuardSnapshot) => {
    const mapped = snapshotFromBackend(remote, readingsRef.current ?? undefined);
    setSnapshot(mapped);
    setProfileState(mapped.requestedProfile);
    if (mapped.criticalPressure || mapped.crashRecovery || mapped.restartLoopBlocked) {
      setEmergencyDismissed(false);
    }
    return mapped;
  }, []);

  const setProfile = useCallback(
    (next: ResourceProfile) => {
      setProfileState(next);
      saveGuardProfile(next);
      void guardSetProfile(next).then((remote) => {
        if (remote) applyBackend(remote);
      });
    },
    [applyBackend],
  );

  const refresh = useCallback(async () => {
    const host = await hostResources().catch(() => emptyHostReading());
    const stepped = stepTippyGuard({
      state: stateRef.current,
      host,
      obs: null,
      requestedProfile: profile,
    });
    stateRef.current = stepped.state;
    readingsRef.current = stepped.snapshot.readings;
    void logResourceDecision(stepped.logLine).catch(() => undefined);

    // Host critical pressure must trigger real backend emergency stop (not log-only).
    if (stepped.decision.criticalPressure) {
      const stopped = await guardEmergencyStop(
        `Tippy Guard emergency stop — ${stepped.decision.reasons.join(", ") || "critical host pressure"}.`,
      );
      if (stopped) {
        return applyBackend(stopped);
      }
    }

    const remote = await guardGetSnapshot();
    if (remote) {
      return applyBackend(remote);
    }
    // Fallback telemetry only — never claim full Guard protection.
    setSnapshot(stepped.snapshot);
    return stepped.snapshot;
  }, [applyBackend, profile]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      void refresh();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    let unlistenEmergency: (() => void) | undefined;
    let unlistenSnapshot: (() => void) | undefined;
    let unlistenKills: (() => void) | undefined;
    void onGuardEmergency((payload) => {
      if (isBackendGuardSnapshot(payload)) {
        setBackendEmergency(payload);
        applyBackend(payload);
        setEmergencyDismissed(false);
      }
    })
      .then((unlisten) => {
        unlistenEmergency = unlisten;
      })
      .catch(() => undefined);
    void onGuardSnapshot((payload) => {
      if (isBackendGuardSnapshot(payload)) {
        applyBackend(payload);
      }
    })
      .then((unlisten) => {
        unlistenSnapshot = unlisten;
      })
      .catch(() => undefined);
    void onGuardKills((kills) => {
      setKillSummary(summarizeKills(kills));
    })
      .then((unlisten) => {
        unlistenKills = unlisten;
      })
      .catch(() => undefined);
    return () => {
      unlistenEmergency?.();
      unlistenSnapshot?.();
      unlistenKills?.();
    };
  }, [applyBackend]);

  const lead = leadActiveJob(input.jobs);
  const summary = lead
    ? summarizeProjectJobs(
        lead.projectId,
        input.project?.projectId === lead.projectId
          ? input.project.name
          : lead.projectName,
        lead.projectName,
        input.jobs,
        input.project?.projectId === lead.projectId ? input.project.jobs : undefined,
      )
    : null;

  let emergency: EmergencyPauseState | null = null;
  if (backendEmergency && snapshot) {
    emergency = buildEmergencyPauseState({
      snapshot,
      issue: backendEmergency.lastIssue ?? backendEmergency.message,
      projectId: summary?.projectId ?? null,
      projectName: summary?.projectName ?? null,
      stage: summary?.stageLabel ?? null,
      lastVerifiedProgress: summary?.percent ?? null,
      processingStopped: killSummary.processingStopped,
      workersTerminated: killSummary.workersTerminated,
      checkpointExists: null,
      sourceRecordingStatus: null,
      recoveryState: backendEmergency.restartLoopBlocked
        ? "Restart-loop lock active"
        : backendEmergency.crashRecovery
          ? "Crash recovery — manual resume only"
          : "Emergency stop active",
    });
    emergency = {
      ...emergency,
      visible: !emergencyDismissed && !input.dismissed,
      canResumeSafeMode: false,
    };
  } else if (snapshot) {
    const base = buildEmergencyPauseState({
      snapshot,
      projectId: summary?.projectId ?? null,
      projectName: summary?.projectName ?? null,
      stage: summary?.stageLabel ?? null,
      lastVerifiedProgress: summary?.percent ?? null,
      processingStopped: null,
      workersTerminated: null,
      checkpointExists: null,
      sourceRecordingStatus: null,
    });
    emergency = {
      ...base,
      visible: base.visible && !emergencyDismissed && !input.dismissed,
    };
  }

  return {
    profile,
    setProfile,
    snapshot,
    emergency,
    refresh,
    dismissEmergency: () => {
      setEmergencyDismissed(true);
      void guardAcknowledgeEmergency().then((remote) => {
        if (remote) applyBackend(remote);
      });
    },
    resumeSafeMode: () => {
      if (!snapshot?.backendGuardActive || snapshot.crashRecovery || snapshot.restartLoopBlocked) {
        return;
      }
      setProfile("streaming_safe");
      setEmergencyDismissed(true);
      void guardAcknowledgeEmergency().then((remote) => {
        if (remote) applyBackend(remote);
      });
    },
  };
}
