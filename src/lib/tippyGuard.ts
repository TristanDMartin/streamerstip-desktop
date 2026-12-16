import {
  CRITICAL_PRESSURE,
  detectCriticalPressure,
  isResourceProfile,
  limitsForProfile,
  preferredStartupProfile,
  resolveEffectiveProfile,
  RESOURCE_PROFILE_LABELS,
  RESOURCE_PROFILES,
  type ResourceProfile,
} from "../obs/resourceProfile";
import {
  initialResourceState,
  resourceSampleFrom,
  stepResourceMonitor,
  type HostReading,
  type ObsReading,
  type ResourceDecision,
  type ResourceSample,
  type ResourceState,
} from "../obs/resourceMonitor";

/** Creator-facing Tippy Guard UI contract (frontend). Aligns with backend when published. */
export const TIPPY_GUARD_POLICY = "tippy.guard.ui.v1" as const;
export const TIPPY_GUARD_PROFILE_KEY = "tippy.resourceProfile";
export const TIPPY_GUARD_EMERGENCY_TITLE =
  "Tippy paused processing to protect your PC";

export type GuardPressureLevel =
  | "normal"
  | "elevated"
  | "high"
  | "critical"
  | "crash_recovery";

export interface GuardReading {
  label: string;
  value: string | null;
  measured: boolean;
}

/** Where Guard status came from. Fallback must never be shown as full protection. */
export type GuardProtectionSource = "backend" | "fallback";

export interface TippyGuardSnapshot {
  policy: typeof TIPPY_GUARD_POLICY | "tippy.guard.v1";
  requestedProfile: ResourceProfile;
  effectiveProfile: ResourceProfile;
  /** Backend emergency always-on; frontend cannot disable it. */
  emergencyProtectionEnabled: true;
  /** True only when `guard_get_snapshot` / tippy://guard events are live. */
  backendGuardActive: boolean;
  protectionSource: GuardProtectionSource;
  obsPriority: boolean;
  pressureLevel: GuardPressureLevel;
  suspendProcessing: boolean;
  criticalPressure: boolean;
  /** Backend emergency popup flag — false after Keep Paused. */
  emergencyActive: boolean;
  intensiveBlocked: boolean;
  crashRecovery: boolean;
  restartLoopBlocked: boolean;
  uncleanExitCount: number;
  reasons: string[];
  readings: GuardReading[];
  sampleAtMs: number | null;
  canResumeSafeMode: boolean;
  statusMessage: string;
  /** Backend safety surface — unavailable values stay measured:false in readings. */
  telemetryHealth?: string;
  containmentStatus?: string;
  containmentVerified?: boolean;
  activeAiProvider?: string | null;
  processingStage?: string | null;
  analysisWindowsCompleted?: number | null;
  analysisWindowsTotal?: number | null;
  lastVerifiedCheckpoint?: string | null;
  workerMemoryMb?: number | null;
}

export interface EmergencyPauseClaim {
  issue: string | null;
  projectId: string | null;
  projectName: string | null;
  stage: string | null;
  lastVerifiedProgress: number | null;
  processingStopped: boolean | null;
  workersTerminated: boolean | null;
  checkpointExists: boolean | null;
  sourceRecordingStatus: string | null;
  recoveryState: string | null;
}

export type EmergencyActionPhase = "idle" | "pending" | "success" | "failure";

export interface EmergencyPauseState extends EmergencyPauseClaim {
  visible: boolean;
  title: typeof TIPPY_GUARD_EMERGENCY_TITLE;
  canResumeSafeMode: boolean;
  protectionSource: GuardProtectionSource;
  actionPhase?: EmergencyActionPhase;
  actionMessage?: string | null;
}

export { RESOURCE_PROFILES, RESOURCE_PROFILE_LABELS, isResourceProfile };
export type { ResourceProfile };

export function loadGuardProfile(): ResourceProfile {
  try {
    const stored = localStorage.getItem(TIPPY_GUARD_PROFILE_KEY);
    if (stored && isResourceProfile(stored)) return stored;
  } catch {
    // Use startup default when storage is unavailable.
  }
  return preferredStartupProfile();
}

export function saveGuardProfile(profile: ResourceProfile): void {
  try {
    localStorage.setItem(TIPPY_GUARD_PROFILE_KEY, profile);
  } catch {
    // Preference stays in memory for this session.
  }
}

export function formatMeasuredPercent(value: number | null): GuardReading {
  if (value === null || !Number.isFinite(value)) {
    return { label: "", value: null, measured: false };
  }
  return { label: "", value: `${Math.round(value)}%`, measured: true };
}

export function buildGuardReadings(sample: ResourceSample | null): GuardReading[] {
  if (!sample) {
    return [
      { label: "CPU", value: null, measured: false },
      { label: "Memory", value: null, measured: false },
      { label: "GPU", value: null, measured: false },
      { label: "VRAM free", value: null, measured: false },
      { label: "OBS", value: null, measured: false },
    ];
  }
  const vramFree =
    sample.vramTotalMb !== null && sample.vramUsedMb !== null
      ? Math.max(0, sample.vramTotalMb - sample.vramUsedMb)
      : null;
  const obsLabel = sample.streaming
    ? "Streaming"
    : sample.recording
      ? "Recording"
      : sample.obsProcessDetected
        ? "Detected"
        : "Not active";
  const sampleExt = sample as ResourceSample & {
    commitPercent?: number | null;
    availPhysMb?: number | null;
  };
  return [
    {
      label: "CPU",
      value: sample.cpuPercent === null ? null : `${Math.round(sample.cpuPercent)}%`,
      measured: sample.cpuPercent !== null,
    },
    {
      label: "Memory",
      value: sample.memoryPercent === null ? null : `${Math.round(sample.memoryPercent)}%`,
      measured: sample.memoryPercent !== null,
    },
    {
      label: "Commit",
      value:
        sampleExt.commitPercent == null || !Number.isFinite(sampleExt.commitPercent)
          ? null
          : `${Math.round(sampleExt.commitPercent)}%`,
      measured: sampleExt.commitPercent != null && Number.isFinite(sampleExt.commitPercent),
    },
    {
      label: "Available",
      value:
        sampleExt.availPhysMb == null || !Number.isFinite(sampleExt.availPhysMb)
          ? null
          : `${Math.round(sampleExt.availPhysMb)} MB`,
      measured: sampleExt.availPhysMb != null && Number.isFinite(sampleExt.availPhysMb),
    },
    {
      label: "GPU",
      value: sample.gpuUtilPercent === null ? null : `${Math.round(sample.gpuUtilPercent)}%`,
      measured: sample.gpuUtilPercent !== null,
    },
    {
      label: "VRAM free",
      value: vramFree === null ? null : `${Math.round(vramFree)} MB`,
      measured: vramFree !== null,
    },
    {
      label: "OBS",
      value: sample.obsProcessDetected || sample.streaming || sample.recording ? obsLabel : null,
      measured: sample.obsProcessDetected || sample.streaming || sample.recording,
    },
  ];
}

export function pressureLevelFor(
  decision: ResourceDecision,
  sample: ResourceSample | null,
): GuardPressureLevel {
  if (decision.criticalPressure) return "critical";
  if (decision.phase === "suspended" && decision.reasons.includes("not_measured")) {
    // Missing telemetry fail-closes intensive work. It is not a crash or emergency.
    return "high";
  }
  if (decision.suspendProcessing) {
    const high = decision.reasons.some((reason) =>
      ["memory", "vram", "cpu", "gpu", "encoder"].includes(reason),
    );
    return high ? "high" : "elevated";
  }
  if (
    sample &&
    ((sample.cpuPercent !== null && sample.cpuPercent >= 75) ||
      (sample.memoryPercent !== null && sample.memoryPercent >= 80))
  ) {
    return "elevated";
  }
  return "normal";
}

export function stepTippyGuard(input: {
  state: ResourceState;
  host: HostReading;
  obs: ObsReading | null;
  requestedProfile: ResourceProfile;
  atMs?: number;
}): {
  state: ResourceState;
  decision: ResourceDecision;
  sample: ResourceSample;
  snapshot: TippyGuardSnapshot;
  logLine: string;
} {
  const atMs = input.atMs ?? Date.now();
  const sample = resourceSampleFrom(atMs, input.host, input.obs);
  const effective = resolveEffectiveProfile(input.requestedProfile, sample);
  const limits = limitsForProfile(effective);
  const criticalReasons = detectCriticalPressure(sample);
  const stepped = stepResourceMonitor(input.state, sample, {
    suspendAt: limits.suspendAt,
    resumeAt: limits.resumeAt,
    criticalReasons,
  });
  const pressureLevel = pressureLevelFor(stepped.decision, sample);
  const snapshot: TippyGuardSnapshot = {
    policy: TIPPY_GUARD_POLICY,
    requestedProfile: input.requestedProfile,
    effectiveProfile: effective,
    emergencyProtectionEnabled: true,
    backendGuardActive: false,
    protectionSource: "fallback",
    obsPriority: true,
    pressureLevel,
    suspendProcessing: stepped.decision.suspendProcessing,
    criticalPressure: stepped.decision.criticalPressure,
    emergencyActive: stepped.decision.criticalPressure,
    intensiveBlocked: stepped.decision.suspendProcessing,
    crashRecovery: pressureLevel === "crash_recovery",
    restartLoopBlocked: false,
    uncleanExitCount: 0,
    reasons: stepped.decision.reasons,
    readings: buildGuardReadings(sample),
    sampleAtMs: sample.atMs,
    canResumeSafeMode: false,
    statusMessage:
      "Host readings only. Backend Tippy Guard commands are unavailable — this is not full protection.",
  };
  return {
    state: stepped.state,
    decision: stepped.decision,
    sample,
    snapshot,
    logLine: JSON.stringify({
      ...stepped.decision, source:"desktop-policy", scope:"intensive-admission",
      pressureLevel, requestedProfile:input.requestedProfile, effectiveProfile:effective,
      gpuUtilPercent:sample.gpuUtilPercent, gpuSampledAtMs:input.host.gpuSampledAtMs ?? null,
      gpuSampleAgeMs:input.host.gpuSampledAtMs == null ? null : atMs-input.host.gpuSampledAtMs,
      suspendGpu:limits.suspendAt.gpuUtilPercent, resumeGpu:limits.resumeAt.gpuUtilPercent,
      gpuThresholdMet:sample.gpuUtilPercent == null ? null : sample.gpuUtilPercent>=limits.suspendAt.gpuUtilPercent,
      cpuPercent:sample.cpuPercent, suspendCpu:limits.suspendAt.cpuPercent,
      resumeCpu:limits.resumeAt.cpuPercent, stableSinceMs:stepped.state.stableSinceMs,
      transition:input.state.phase===stepped.state.phase ? "sample" : stepped.state.phase,
      workerAction:"unconfirmed",
    }),
  };
}

// Combine policy observations without claiming a worker actually stopped.
// A native heartbeat cannot clear a local hold before its own cooldown ends.
export function combinePressure(native:TippyGuardSnapshot, local:TippyGuardSnapshot|null):TippyGuardSnapshot {
  if (!local || native.restartLoopBlocked || native.crashRecovery || native.emergencyActive || native.criticalPressure) return native;
  const rank:Record<GuardPressureLevel,number>={normal:0,elevated:1,high:2,critical:3,crash_recovery:4};
  const pressureLevel=rank[local.pressureLevel]>rank[native.pressureLevel]?local.pressureLevel:native.pressureLevel;
  if(!local.suspendProcessing && pressureLevel===native.pressureLevel)return native;
  return {...native, pressureLevel, effectiveProfile:local.effectiveProfile,
    criticalPressure:native.criticalPressure||local.criticalPressure,
    suspendProcessing:native.suspendProcessing||local.suspendProcessing,
    intensiveBlocked:native.intensiveBlocked||local.intensiveBlocked,
    reasons:[...new Set([...local.reasons,...(native.pressureLevel==="normal"?[]:native.reasons)])],
    canResumeSafeMode:native.canResumeSafeMode&&!local.suspendProcessing,
    statusMessage:local.suspendProcessing
      ? "New intensive work is on hold ("+local.reasons.join(", ")+"). Worker status is tracked separately."
      : "Resource pressure is elevated.",
  };
}

export function buildEmergencyPauseState(input: {
  snapshot: TippyGuardSnapshot;
  projectId?: string | null;
  projectName?: string | null;
  stage?: string | null;
  lastVerifiedProgress?: number | null;
  processingStopped?: boolean | null;
  workersTerminated?: boolean | null;
  checkpointExists?: boolean | null;
  sourceRecordingStatus?: string | null;
  issue?: string | null;
  recoveryState?: string | null;
}): EmergencyPauseState {
  // Popup stays up only for an active emergency (or fallback critical). Crash
  // recovery alone keeps intensive work blocked via banner, not a modal.
  const visible =
    input.snapshot.emergencyActive ||
    (input.snapshot.criticalPressure && !input.snapshot.backendGuardActive) ||
    input.snapshot.restartLoopBlocked;
  const issue =
    input.issue ??
    (visible
      ? input.snapshot.statusMessage || humanizeGuardReasons(input.snapshot.reasons)
      : null);
  const recoveryState =
    input.recoveryState ??
    (input.snapshot.restartLoopBlocked
      ? "Restart-loop lock active"
      : input.snapshot.crashRecovery
        ? "Crash recovery — intensive work stays blocked until Resume in Safe Mode"
        : input.snapshot.backendGuardActive
          ? null
          : "Fallback telemetry only");
  return {
    visible,
    title: TIPPY_GUARD_EMERGENCY_TITLE,
    issue,
    projectId: input.projectId ?? null,
    projectName: input.projectName ?? null,
    stage: input.stage ?? null,
    lastVerifiedProgress:
      input.lastVerifiedProgress === undefined ? null : input.lastVerifiedProgress,
    processingStopped:
      input.processingStopped === undefined ? null : input.processingStopped,
    workersTerminated:
      input.workersTerminated === undefined ? null : input.workersTerminated,
    checkpointExists:
      input.checkpointExists === undefined ? null : input.checkpointExists,
    sourceRecordingStatus: input.sourceRecordingStatus ?? null,
    recoveryState,
    // Allow a Resume attempt whenever backend Guard is live and not restart-loop locked.
    // Backend admission returns the concrete refusal reason when unsafe.
    canResumeSafeMode:
      input.snapshot.backendGuardActive && !input.snapshot.restartLoopBlocked,
    protectionSource: input.snapshot.protectionSource,
  };
}

export function protectionBanner(snapshot: TippyGuardSnapshot | null): string {
  if (!snapshot) {
    return "Tippy Guard status unknown — waiting for backend.";
  }
  if (!snapshot.backendGuardActive) {
    return "Telemetry only — backend Tippy Guard is not connected. Do not treat the PC as fully protected.";
  }
  if (snapshot.restartLoopBlocked) {
    return snapshot.statusMessage || "Restart-loop protection is blocking intensive work.";
  }
  if (snapshot.crashRecovery || snapshot.criticalPressure) {
    return snapshot.statusMessage || "Tippy Guard has paused intensive work.";
  }
  if (snapshot.intensiveBlocked) {
    return snapshot.statusMessage || "Intensive processing is blocked by Tippy Guard.";
  }
  return snapshot.statusMessage || "Backend Tippy Guard is active.";
}

export function humanizeGuardReasons(reasons: readonly string[]): string {
  if (reasons.length === 0) return "Resource pressure required a protective pause.";
  const labels = reasons.map((reason) => {
    switch (reason) {
      case "critical_cpu":
        return "CPU critically high";
      case "critical_memory":
        return "Memory critically high";
      case "critical_vram":
        return "GPU memory critically low";
      case "cpu":
        return "CPU pressure";
      case "memory":
        return "Memory pressure";
      case "gpu":
        return "GPU pressure";
      case "vram":
        return "Low VRAM";
      case "encoder":
        return "Encoder pressure";
      case "not_measured":
        return "Host metrics not measured yet";
      default:
        return reason.replaceAll("_", " ");
    }
  });
  return labels.join(" · ");
}

export function pressureLabel(level: GuardPressureLevel): string {
  switch (level) {
    case "normal":
      return "Normal";
    case "elevated":
      return "Elevated";
    case "high":
      return "High";
    case "critical":
      return "Critical";
    case "crash_recovery":
      return "Crash recovery";
  }
}

export function toContractSnapshot(
  snapshot: TippyGuardSnapshot,
  sample: ResourceSample | null,
): import("./tippyGuardContract").TippyGuardSnapshotContract {
  const vramFree =
    sample && sample.vramTotalMb !== null && sample.vramUsedMb !== null
      ? Math.max(0, sample.vramTotalMb - sample.vramUsedMb)
      : null;
  const measured = Boolean(
    sample && sample.cpuPercent !== null && sample.memoryPercent !== null,
  );
  return {
    schemaVersion: 1,
    profile: snapshot.requestedProfile,
    effectiveProfile: snapshot.effectiveProfile,
    level: snapshot.pressureLevel,
    obsActive: Boolean(sample?.streaming || sample?.recording || sample?.obsProcessDetected),
    processingAllowed: !snapshot.suspendProcessing,
    intensiveBlocked: snapshot.suspendProcessing || snapshot.criticalPressure,
    emergencyActive: snapshot.criticalPressure,
    lastHeartbeatAt: new Date(snapshot.sampleAtMs ?? Date.now()).toISOString(),
    telemetry: {
      cpuPercent: sample?.cpuPercent ?? null,
      ramPercent: sample?.memoryPercent ?? null,
      commitPercent: null,
      gpuUtilPercent: sample?.gpuUtilPercent ?? null,
      vramFreeMb: vramFree,
      childProcesses: null,
      measured,
    },
    message: !snapshot.backendGuardActive
      ? snapshot.statusMessage
      : snapshot.criticalPressure
        ? humanizeGuardReasons(snapshot.reasons)
        : snapshot.suspendProcessing
          ? `Processing suspended (${snapshot.reasons.join(", ") || "waiting"})`
          : snapshot.statusMessage ||
            `Backend Tippy Guard active under ${RESOURCE_PROFILE_LABELS[snapshot.effectiveProfile]}.`,
  };
}

export function emptyHostReading(): HostReading {
  return {
    cpuPercent: null,
    memoryPercent: null,
    gpuUtilPercent: null,
    vramTotalMb: null,
    vramUsedMb: null,
    encoderUtilPercent: null,
    availPhysMb: null,
    commitPercent: null,
    memoryMeasured: false,
  };
}

export function createGuardState(): ResourceState {
  return initialResourceState();
}

export const GUARD_CRITICAL_FLOOR = CRITICAL_PRESSURE;
