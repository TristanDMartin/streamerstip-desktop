/**
 * Shared Tippy Guard UI ↔ backend contract (schemaVersion 1).
 * Mirrors internal/tippy-guard-contract.md. Frontend must not invent telemetry.
 */

export type TippyGuardProfile =
  | "automatic"
  | "streaming_safe"
  | "lightweight"
  | "balanced"
  | "high_performance";

export type TippyGuardLevel =
  | "normal"
  | "elevated"
  | "high"
  | "critical"
  | "crash_recovery";

export type TippyJobStatus =
  | "queued"
  | "running"
  | "paused"
  | "cancelling"
  | "cancelled"
  | "completed"
  | "failed"
  | "interrupted"
  | "awaiting_manual_resume";

export type TippyJobStage =
  | "init"
  | "import"
  | "probing"
  | "proxy"
  | "audio_extraction"
  | "transcription"
  | "ocr"
  | "visual_nomination"
  | "temporal_review"
  | "editorial_selection"
  | "thumbnails"
  | "waveforms"
  | "director_render"
  | "library_ingest"
  | "idle"
  | "unknown";

export interface TippyGuardSnapshotContract {
  schemaVersion: 1;
  profile: TippyGuardProfile;
  effectiveProfile: TippyGuardProfile;
  level: TippyGuardLevel;
  obsActive: boolean;
  processingAllowed: boolean;
  intensiveBlocked: boolean;
  emergencyActive: boolean;
  lastHeartbeatAt: string;
  telemetry: {
    cpuPercent: number | null;
    ramPercent: number | null;
    commitPercent: number | null;
    gpuUtilPercent: number | null;
    vramFreeMb: number | null;
    childProcesses: number | null;
    measured: boolean;
  };
  message: string;
}

export interface TippyJobProgress {
  schemaVersion: 1;
  jobId: string;
  projectId: string | null;
  projectName: string | null;
  status: TippyJobStatus;
  stage: TippyJobStage;
  progressPercent: number | null;
  elapsedMs: number;
  etaMs: number | null;
  checkpointExists: boolean;
  checkpointLabel: string | null;
  lastVerifiedProgress: string | null;
  sourceRecordingOk: boolean | null;
  error: string | null;
  canResume: boolean;
  updatedAt: string;
}

export interface TippyEmergencyEvent {
  schemaVersion: 1;
  at: string;
  level: "critical" | "crash_recovery";
  issue: string;
  projectId: string | null;
  projectName: string | null;
  stage: TippyJobStage | null;
  lastVerifiedProgress: string | null;
  processingStopped: true;
  checkpointExists: boolean;
  sourceRecordingStatus: "ok" | "unknown" | "missing" | "locked";
  suggestedActions: string[];
  resumeAvailable: false;
}

export const GUARD_EVENT_SNAPSHOT = "tippy://guard/snapshot";
export const GUARD_EVENT_JOB = "tippy://guard/job";
export const GUARD_EVENT_EMERGENCY = "tippy://guard/emergency";
