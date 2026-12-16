import { useCallback, useEffect, useRef, useState } from "react";

import {
  guardAcknowledgeEmergency,
  guardEmergencyStop,
  guardGetSnapshot,
  guardRecoveryStatus,
  guardResumeSafeMode,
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
  combinePressure,
  buildEmergencyPauseState,
  createGuardState,
  emptyHostReading,
  isResourceProfile,
  loadGuardProfile,
  saveGuardProfile,
  stepTippyGuard,
  type EmergencyActionPhase,
  type EmergencyPauseState,
  type GuardPressureLevel,
  type ResourceProfile,
  type TippyGuardSnapshot,
} from "./tippyGuard";
import type { JobListItem, Project } from "../types";
import { leadActiveJob, summarizeProjectJobs } from "./processingStages";

const ACTION_TIMEOUT_MS = 12_000;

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

/** Keep Paused must not be undone by the 5s poll calling emergency_stop again. */
export function shouldRearmEmergencyStop(
  remote: BackendGuardSnapshot | null,
  criticalPressure: boolean,
): boolean {
  if (!criticalPressure) return false;
  if (!remote) return true;
  if (remote.emergencyActive) return false;
  if (remote.crashRecovery || remote.intensiveBlocked) return false;
  if (remote.telemetryHealth === "unavailable" || remote.telemetryHealth === "stale") {
    return false;
  }
  return true;
}

export function snapshotFromBackend(
  remote: BackendGuardSnapshot,
  readingsHost?: TippyGuardSnapshot["readings"],
): TippyGuardSnapshot {
  const profile = isResourceProfile(remote.profile) ? remote.profile : "automatic";
  const pressureLevel = levelFromBackend(remote.level);
  const safetyReadings: TippyGuardSnapshot["readings"] = [
    {
      label: "Telemetry",
      value: remote.telemetryHealth ?? "unavailable",
      measured: remote.telemetryHealth === "ok",
    },
    {
      label: "Containment",
      value: remote.containmentVerified
        ? remote.containmentStatus ?? "verified"
        : remote.containmentStatus ?? "unverified",
      measured: Boolean(remote.containmentVerified),
    },
    {
      label: "AI provider",
      value: remote.activeAiProvider ?? null,
      measured: Boolean(remote.activeAiProvider),
    },
    {
      label: "Stage",
      value: remote.processingStage ?? null,
      measured: Boolean(remote.processingStage),
    },
    {
      label: "Windows",
      value:
        remote.analysisWindowsCompleted != null && remote.analysisWindowsTotal != null
          ? `${remote.analysisWindowsCompleted}/${remote.analysisWindowsTotal}`
          : null,
      measured:
        remote.analysisWindowsCompleted != null && remote.analysisWindowsTotal != null,
    },
    {
      label: "Checkpoint",
      value: remote.lastVerifiedCheckpoint ?? null,
      measured: Boolean(remote.lastVerifiedCheckpoint),
    },
    {
      label: "Worker memory",
      value:
        remote.workerMemoryMb != null && Number.isFinite(remote.workerMemoryMb)
          ? `${Math.round(remote.workerMemoryMb)} MB`
          : null,
      measured: remote.workerMemoryMb != null && Number.isFinite(remote.workerMemoryMb),
    },
  ];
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
    emergencyActive: remote.emergencyActive,
    intensiveBlocked: remote.intensiveBlocked,
    crashRecovery: remote.crashRecovery,
    restartLoopBlocked: remote.restartLoopBlocked,
    uncleanExitCount: remote.uncleanExitCount,
    reasons: remote.lastIssue ? [remote.lastIssue] : remote.message ? [remote.message] : [],
    readings: [...(readingsHost ?? []), ...safetyReadings],
    sampleAtMs: Date.parse(remote.lastHeartbeatAt) || Date.now(),
    canResumeSafeMode: !remote.restartLoopBlocked,
    statusMessage: remote.message || remote.lastIssue || "Backend Tippy Guard is active.",
    telemetryHealth: remote.telemetryHealth,
    containmentStatus: remote.containmentStatus,
    containmentVerified: remote.containmentVerified,
    activeAiProvider: remote.activeAiProvider,
    processingStage: remote.processingStage,
    analysisWindowsCompleted: remote.analysisWindowsCompleted,
    analysisWindowsTotal: remote.analysisWindowsTotal,
    lastVerifiedCheckpoint: remote.lastVerifiedCheckpoint,
    workerMemoryMb: remote.workerMemoryMb,
  };
}

function summarizeKills(kills: ProcessKillResult[]): {
  processingStopped: boolean | null;
  workersTerminated: boolean | null;
} {
  if (kills.length === 0) {
    return { processingStopped: true, workersTerminated: true };
  }
  const allDead = kills.every((kill) => kill.verifiedDead);
  const anyRequested = kills.some((kill) => kill.requested);
  return {
    processingStopped: allDead ? true : anyRequested ? false : null,
    workersTerminated: allDead ? true : false,
  };
}

function invokeErrorMessage(error: unknown): string {
  if (typeof error === "string" && error.trim()) return error;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  return "Tippy Guard did not complete that action.";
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
  const [recoveryClaims, setRecoveryClaims] = useState<{
    projectId: string | null;
    projectName: string | null;
    stage: string | null;
    lastVerifiedProgress: number | null;
    processingStopped: boolean | null;
    workersTerminated: boolean | null;
    checkpointExists: boolean | null;
    sourceRecordingStatus: string | null;
    recoveryState: string | null;
  } | null>(null);
  const [emergencyDismissed, setEmergencyDismissed] = useState(false);
  const [actionPhase, setActionPhase] = useState<EmergencyActionPhase>("idle");
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const stateRef = useRef(createGuardState());
  const policyRef = useRef<TippyGuardSnapshot|null>(null);
  const readingsRef = useRef<TippyGuardSnapshot["readings"] | null>(null);
  const actionTimerRef = useRef<number | null>(null);

  const clearActionTimer = useCallback(() => {
    if (actionTimerRef.current != null) {
      window.clearTimeout(actionTimerRef.current);
      actionTimerRef.current = null;
    }
  }, []);

  const beginAction = useCallback(
    (label: string) => {
      clearActionTimer();
      setActionPhase("pending");
      setActionMessage(`${label}…`);
      actionTimerRef.current = window.setTimeout(() => {
        setActionPhase("failure");
        setActionMessage(
          `${label} timed out after ${Math.round(ACTION_TIMEOUT_MS / 1000)}s. Tippy Guard state was not changed.`,
        );
      }, ACTION_TIMEOUT_MS);
    },
    [clearActionTimer],
  );

  const finishAction = useCallback(
    (phase: Exclude<EmergencyActionPhase, "idle" | "pending">, message: string) => {
      clearActionTimer();
      setActionPhase(phase);
      setActionMessage(message);
    },
    [clearActionTimer],
  );

  const refreshRecoveryClaims = useCallback(async () => {
    const status = await guardRecoveryStatus();
    if (!status) return null;
    const claims = {
      projectId: status.projectId,
      projectName: status.projectName,
      stage: status.stage,
      lastVerifiedProgress: status.lastVerifiedProgress,
      processingStopped: status.processingStopped,
      workersTerminated: status.workersTerminated,
      checkpointExists: status.checkpointExists,
      sourceRecordingStatus: status.sourceRecordingStatus,
      recoveryState: status.recoveryState,
    };
    setRecoveryClaims(claims);
    return claims;
  }, []);

  const applyBackend = useCallback((remote: BackendGuardSnapshot) => {
    const mapped = combinePressure(snapshotFromBackend(remote, readingsRef.current ?? undefined), policyRef.current);
    setSnapshot(mapped);
    setProfileState(mapped.requestedProfile);
    // Re-open only for a live emergency / restart-loop incident — not for lingering crashRecovery.
    if (remote.emergencyActive || remote.restartLoopBlocked) {
      setEmergencyDismissed(false);
      setBackendEmergency(remote);
    } else if (!remote.emergencyActive) {
      setBackendEmergency(null);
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
    policyRef.current = stepped.snapshot;
    stateRef.current = stepped.state;
    readingsRef.current = stepped.snapshot.readings;
    void logResourceDecision(stepped.logLine).catch(() => undefined);

    const remote = await guardGetSnapshot();
    if (
      stepped.decision.criticalPressure &&
      shouldRearmEmergencyStop(remote, true)
    ) {
      const stopped = await guardEmergencyStop(
        `Tippy Guard emergency stop — ${stepped.decision.reasons.join(", ") || "critical host pressure"}.`,
      );
      if (stopped) {
        void refreshRecoveryClaims();
        return applyBackend(stopped);
      }
    }
    if (remote) {
      if (remote.emergencyActive || remote.crashRecovery || remote.restartLoopBlocked) {
        void refreshRecoveryClaims();
      }
      return applyBackend(remote);
    }
    setSnapshot(stepped.snapshot);
    return stepped.snapshot;
  }, [applyBackend, profile, refreshRecoveryClaims]);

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
        void refreshRecoveryClaims();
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
      clearActionTimer();
    };
  }, [applyBackend, clearActionTimer, refreshRecoveryClaims]);

  const lead = leadActiveJob(input.jobs, input.project?.projectId ?? null);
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
  if (snapshot) {
    const base = buildEmergencyPauseState({
      snapshot,
      issue: backendEmergency?.lastIssue ?? backendEmergency?.message ?? snapshot.statusMessage,
      projectId: recoveryClaims?.projectId ?? summary?.projectId ?? null,
      projectName: recoveryClaims?.projectName ?? summary?.projectName ?? null,
      stage: recoveryClaims?.stage ?? summary?.stageLabel ?? null,
      lastVerifiedProgress:
        recoveryClaims?.lastVerifiedProgress ?? summary?.percent ?? null,
      processingStopped:
        recoveryClaims?.processingStopped ?? killSummary.processingStopped,
      workersTerminated:
        recoveryClaims?.workersTerminated ?? killSummary.workersTerminated,
      checkpointExists: recoveryClaims?.checkpointExists ?? null,
      sourceRecordingStatus: recoveryClaims?.sourceRecordingStatus ?? null,
      recoveryState: recoveryClaims?.recoveryState ?? null,
    });
    emergency = {
      ...base,
      visible: base.visible && !emergencyDismissed && !input.dismissed,
      actionPhase,
      actionMessage,
    };
  }

  return {
    profile,
    setProfile,
    snapshot,
    emergency,
    refresh,
    dismissEmergency: () => {
      beginAction("Keeping paused");
      void guardAcknowledgeEmergency()
        .then(async (remote) => {
          if (!remote) {
            finishAction(
              "failure",
              "Keep Paused failed — Tippy Guard did not acknowledge the emergency.",
            );
            return;
          }
          applyBackend(remote);
          setEmergencyDismissed(true);
          await refreshRecoveryClaims();
          finishAction(
            "success",
            remote.crashRecovery || remote.intensiveBlocked
              ? "Paused. Intensive work stays blocked; you can keep using Tippy."
              : "Emergency dismissed.",
          );
        })
        .catch((error) => {
          finishAction("failure", invokeErrorMessage(error));
        });
    },
    resumeSafeMode: () => {
      beginAction("Resuming in Safe Mode");
      void guardResumeSafeMode()
        .then(async (remote) => {
          if (!isBackendGuardSnapshot(remote)) {
            finishAction(
              "failure",
              "Resume in Safe Mode failed — Tippy Guard returned an unexpected response.",
            );
            return;
          }
          setProfileState("streaming_safe");
          saveGuardProfile("streaming_safe");
          applyBackend(remote);
          setEmergencyDismissed(true);
          await refreshRecoveryClaims();
          finishAction(
            "success",
            "Resumed in Streaming Safe. Intensive work is allowed under Tippy Guard limits.",
          );
        })
        .catch((error) => {
          // Keep popup up with the refusal reason — never silent no-op.
          setEmergencyDismissed(false);
          finishAction("failure", invokeErrorMessage(error));
        });
    },
  };
}
