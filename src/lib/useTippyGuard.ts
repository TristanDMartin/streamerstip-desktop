import { useCallback, useEffect, useRef, useState } from "react";

import {
  guardAcknowledgeEmergency,
  guardGetSnapshot,
  guardSetProfile,
  hostResources,
  logResourceDecision,
  onGuardEmergency,
  onGuardSnapshot,
} from "../api";
import {
  buildEmergencyPauseState,
  createGuardState,
  emptyHostReading,
  loadGuardProfile,
  saveGuardProfile,
  stepTippyGuard,
  toContractSnapshot,
  type EmergencyPauseState,
  type ResourceProfile,
  type TippyGuardSnapshot,
} from "./tippyGuard";
import type { TippyEmergencyEvent, TippyGuardSnapshotContract } from "./tippyGuardContract";
import type { JobListItem, Project } from "../types";
import { leadActiveJob, summarizeProjectJobs } from "./processingStages";

function isContractSnapshot(value: unknown): value is TippyGuardSnapshotContract {
  return Boolean(
    value &&
      typeof value === "object" &&
      (value as TippyGuardSnapshotContract).schemaVersion === 1 &&
      typeof (value as TippyGuardSnapshotContract).profile === "string",
  );
}

function isEmergencyEvent(value: unknown): value is TippyEmergencyEvent {
  return Boolean(
    value &&
      typeof value === "object" &&
      (value as TippyEmergencyEvent).schemaVersion === 1 &&
      (value as TippyEmergencyEvent).processingStopped === true,
  );
}

function snapshotFromContract(contract: TippyGuardSnapshotContract): TippyGuardSnapshot {
  const readings = [
    {
      label: "CPU",
      value: contract.telemetry.cpuPercent === null ? null : `${Math.round(contract.telemetry.cpuPercent)}%`,
      measured: contract.telemetry.cpuPercent !== null,
    },
    {
      label: "Memory",
      value: contract.telemetry.ramPercent === null ? null : `${Math.round(contract.telemetry.ramPercent)}%`,
      measured: contract.telemetry.ramPercent !== null,
    },
    {
      label: "GPU",
      value: contract.telemetry.gpuUtilPercent === null ? null : `${Math.round(contract.telemetry.gpuUtilPercent)}%`,
      measured: contract.telemetry.gpuUtilPercent !== null,
    },
    {
      label: "VRAM free",
      value: contract.telemetry.vramFreeMb === null ? null : `${Math.round(contract.telemetry.vramFreeMb)} MB`,
      measured: contract.telemetry.vramFreeMb !== null,
    },
    {
      label: "OBS",
      value: contract.obsActive ? "Active" : null,
      measured: contract.obsActive,
    },
  ];
  return {
    policy: "tippy.guard.ui.v1",
    requestedProfile: contract.profile,
    effectiveProfile: contract.effectiveProfile,
    emergencyProtectionEnabled: true,
    obsPriority: true,
    pressureLevel: contract.level,
    suspendProcessing: !contract.processingAllowed,
    criticalPressure: contract.emergencyActive || contract.level === "critical",
    reasons: contract.message ? [contract.message] : [],
    readings,
    sampleAtMs: Date.parse(contract.lastHeartbeatAt) || Date.now(),
    canResumeSafeMode: contract.processingAllowed && !contract.emergencyActive && contract.level !== "crash_recovery",
  };
}

export function useTippyGuard(input: {
  jobs: JobListItem[];
  project: Project | null;
  dismissed?: boolean;
}) {
  const [profile, setProfileState] = useState<ResourceProfile>(() => loadGuardProfile());
  const [snapshot, setSnapshot] = useState<TippyGuardSnapshot | null>(null);
  const [backendEmergency, setBackendEmergency] = useState<TippyEmergencyEvent | null>(null);
  const [emergencyDismissed, setEmergencyDismissed] = useState(false);
  const stateRef = useRef(createGuardState());

  const setProfile = useCallback((next: ResourceProfile) => {
    setProfileState(next);
    saveGuardProfile(next);
    void guardSetProfile(next);
  }, []);

  const refresh = useCallback(async () => {
    const remote = await guardGetSnapshot();
    if (isContractSnapshot(remote)) {
      const mapped = snapshotFromContract(remote);
      setSnapshot(mapped);
      setProfileState(remote.profile);
      if (mapped.criticalPressure) setEmergencyDismissed(false);
      return mapped;
    }
    const host = await hostResources().catch(() => emptyHostReading());
    const stepped = stepTippyGuard({
      state: stateRef.current,
      host,
      obs: null,
      requestedProfile: profile,
    });
    stateRef.current = stepped.state;
    setSnapshot(stepped.snapshot);
    void logResourceDecision(stepped.logLine).catch(() => undefined);
    // Keep contract-shaped log for Codex alignment without inventing fields.
    void toContractSnapshot(stepped.snapshot, stepped.sample);
    if (stepped.snapshot.criticalPressure) {
      setEmergencyDismissed(false);
    }
    return stepped.snapshot;
  }, [profile]);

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
    void onGuardEmergency((payload) => {
      if (isEmergencyEvent(payload)) {
        setBackendEmergency(payload);
        setEmergencyDismissed(false);
      }
    }).then((unlisten) => {
      unlistenEmergency = unlisten;
    }).catch(() => undefined);
    void onGuardSnapshot((payload) => {
      if (isContractSnapshot(payload)) {
        setSnapshot(snapshotFromContract(payload));
      }
    }).then((unlisten) => {
      unlistenSnapshot = unlisten;
    }).catch(() => undefined);
    return () => {
      unlistenEmergency?.();
      unlistenSnapshot?.();
    };
  }, []);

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
  if (backendEmergency) {
    emergency = {
      visible: !emergencyDismissed && !input.dismissed,
      title: "Tippy paused processing to protect your PC",
      issue: backendEmergency.issue,
      projectId: backendEmergency.projectId,
      projectName: backendEmergency.projectName,
      stage: backendEmergency.stage,
      lastVerifiedProgress: backendEmergency.lastVerifiedProgress
        ? Number.parseInt(backendEmergency.lastVerifiedProgress, 10)
        : null,
      processingStopped: true,
      checkpointExists: backendEmergency.checkpointExists,
      sourceRecordingStatus: backendEmergency.sourceRecordingStatus,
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
      void guardAcknowledgeEmergency();
    },
    resumeSafeMode: () => {
      setProfile("streaming_safe");
      setEmergencyDismissed(true);
      void guardAcknowledgeEmergency();
    },
  };
}
