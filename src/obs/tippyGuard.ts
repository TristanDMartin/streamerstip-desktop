/**
 * Tippy Guard — creator-facing API over the existing resource monitor.
 * Contract: internal/tippy-guard-contract.md (schemaVersion 1).
 */
import {
  detectCriticalPressure,
  limitsForProfile,
  resolveEffectiveProfile,
  type ResourceProfile,
} from './resourceProfile'
import {
  initialResourceState,
  stepResourceMonitor,
  type ResourceDecision,
  type ResourceSample,
  type ResourceState,
} from './resourceMonitor'

export const TIPPY_GUARD_SCHEMA = 1 as const
export const TIPPY_GUARD_POLICY = 'tippy.guard.v1'

export type TippyGuardProfile =
  | 'automatic'
  | 'streaming_safe'
  | 'lightweight'
  | 'balanced'
  | 'high_performance'

export type TippyGuardLevel =
  | 'normal'
  | 'elevated'
  | 'high'
  | 'critical'
  | 'crash_recovery'

export type TippyJobStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'cancelling'
  | 'cancelled'
  | 'completed'
  | 'failed'
  | 'interrupted'
  | 'awaiting_manual_resume'

export type TippyJobStage =
  | 'init'
  | 'import'
  | 'probing'
  | 'proxy'
  | 'audio_extraction'
  | 'transcription'
  | 'ocr'
  | 'visual_nomination'
  | 'temporal_review'
  | 'editorial_selection'
  | 'thumbnails'
  | 'waveforms'
  | 'director_render'
  | 'library_ingest'
  | 'idle'
  | 'unknown'

export interface TippyGuardSnapshot {
  schemaVersion: typeof TIPPY_GUARD_SCHEMA
  policy: typeof TIPPY_GUARD_POLICY
  profile: TippyGuardProfile
  effectiveProfile: TippyGuardProfile
  level: TippyGuardLevel
  obsActive: boolean
  processingAllowed: boolean
  intensiveBlocked: boolean
  emergencyActive: boolean
  lastHeartbeatAt: string
  telemetry: {
    cpuPercent: number | null
    ramPercent: number | null
    commitPercent: number | null
    gpuUtilPercent: number | null
    vramFreeMb: number | null
    childProcesses: number | null
    measured: boolean
  }
  message: string
  decision: ResourceDecision | null
}

export interface TippyJobProgress {
  schemaVersion: typeof TIPPY_GUARD_SCHEMA
  jobId: string
  projectId: string | null
  projectName: string | null
  status: TippyJobStatus
  stage: TippyJobStage
  progressPercent: number | null
  elapsedMs: number
  etaMs: number | null
  checkpointExists: boolean
  checkpointLabel: string | null
  lastVerifiedProgress: string | null
  sourceRecordingOk: boolean | null
  error: string | null
  canResume: boolean
  lastHeartbeatAt: string | null
  updatedAt: string
}

export interface TippyEmergencyEvent {
  schemaVersion: typeof TIPPY_GUARD_SCHEMA
  at: string
  level: 'critical' | 'crash_recovery'
  issue: string
  projectId: string | null
  projectName: string | null
  stage: TippyJobStage | null
  lastVerifiedProgress: string | null
  processingStopped: true
  checkpointExists: boolean
  sourceRecordingStatus: 'ok' | 'unknown' | 'missing' | 'locked'
  suggestedActions: string[]
  resumeAvailable: false
}

export interface TippyGuardControllerState {
  resource: ResourceState
  profile: TippyGuardProfile
  crashRecovery: boolean
  emergencyActive: boolean
  lastEmergency: TippyEmergencyEvent | null
  lastHeartbeatAt: string
}

/** Stages that can still be expensive; Guard gates them via resources, not an 8GB size pause. */
export const INTENSIVE_IMPORT_STAGES = [
  'create_proxy',
  'create_preview_window',
  'extract_audio',
  'detect_silence',
  'detect_scenes',
  'transcribe_media',
  'scout_moments',
  'canonical_vod_job',
] as const

/** Milestone 1 default import: media foundation only (no AI / full proxy). */
export const DEFAULT_IMPORT_STAGES = [
  'probe_media',
  'create_thumbnail',
] as const

/** Explicit Scout analysis plan (not auto-started by import). */
export const ANALYSIS_IMPORT_STAGES = [
  'probe_media',
  'create_thumbnail',
  'extract_audio',
  'detect_silence',
  'detect_scenes',
  'transcribe_media',
  'scout_moments',
] as const

/** Canonical Browse import — one scanner job, no Rust Scout / duplicate ASR. */
export const CANONICAL_IMPORT_STAGES = [
  'probe_media',
  'create_thumbnail',
  'canonical_vod_job',
] as const

/** @deprecated Size-based deferral removed — architecture uses lightweight discovery instead. */
export const LARGE_SOURCE_BYTES = 8_000_000_000

export function toResourceProfile(profile: TippyGuardProfile): ResourceProfile {
  if (profile === 'streaming_safe') return 'lightweight'
  return profile
}

export function resolveGuardEffectiveProfile(
  requested: TippyGuardProfile,
  sample: Pick<ResourceSample, 'streaming' | 'recording'>,
): TippyGuardProfile {
  if (requested === 'streaming_safe') return 'streaming_safe'
  if (requested === 'automatic' && (sample.streaming || sample.recording)) {
    return 'streaming_safe'
  }
  const resolved = resolveEffectiveProfile(toResourceProfile(requested), sample)
  return resolved
}

export function initialGuardState(
  profile: TippyGuardProfile = 'automatic',
  crashRecovery = false,
): TippyGuardControllerState {
  return {
    resource: initialResourceState(),
    profile,
    crashRecovery,
    emergencyActive: crashRecovery,
    lastEmergency: null,
    lastHeartbeatAt: new Date(0).toISOString(),
  }
}

export function levelFromDecision(input: {
  crashRecovery: boolean
  emergencyActive: boolean
  decision: ResourceDecision
  sample: ResourceSample
}): TippyGuardLevel {
  if (input.crashRecovery) return 'crash_recovery'
  if (input.emergencyActive || input.decision.criticalPressure) return 'critical'
  if (input.decision.suspendProcessing) {
    const elevatedOnly =
      input.decision.reasons.length > 0 &&
      input.decision.reasons.every((reason) =>
        ['cpu', 'gpu', 'encoder', 'render_time', 'congestion', 'active_fps'].includes(reason),
      )
    return elevatedOnly ? 'elevated' : 'high'
  }
  if (
    (input.sample.cpuPercent !== null && input.sample.cpuPercent >= 75) ||
    (input.sample.memoryPercent !== null && input.sample.memoryPercent >= 80)
  ) {
    return 'elevated'
  }
  return 'normal'
}

/** Size alone no longer pauses import; return false. Prefer resource Guard + lightweight plan. */
export function shouldDeferIntensiveImport(_sizeBytes: number): boolean {
  return false
}

export function importIncludesFullProxy(stages: readonly string[]): boolean {
  return stages.includes('create_proxy')
}

export function isIntensiveImportJob(jobType: string): boolean {
  return (INTENSIVE_IMPORT_STAGES as readonly string[]).includes(jobType)
}

export function stageFromJobType(jobType: string): TippyJobStage {
  switch (jobType) {
    case 'probe_media':
      return 'probing'
    case 'create_preview_window':
      return 'proxy'
    case 'create_proxy':
      return 'proxy'
    case 'extract_audio':
      return 'audio_extraction'
    case 'create_thumbnail':
      return 'thumbnails'
    case 'transcribe_media':
      return 'transcription'
    case 'scout_moments':
      return 'visual_nomination'
    case 'canonical_vod_job':
      return 'visual_nomination'
    case 'create_export':
    case 'create_short':
      return 'director_render'
    default:
      return 'unknown'
  }
}

export function mapJobStatus(
  state: string,
  intensiveBlocked: boolean,
): TippyJobStatus {
  const normalized = state.toLowerCase()
  if (normalized === 'running') return 'running'
  if (normalized === 'completed') return 'completed'
  if (normalized === 'failed') return 'failed'
  if (normalized === 'cancelled') return 'cancelled'
  if (normalized === 'paused' || normalized === 'waiting_for_user') {
    return intensiveBlocked ? 'awaiting_manual_resume' : 'paused'
  }
  if (normalized === 'queued' || normalized === 'ready' || normalized === 'retrying') {
    return 'queued'
  }
  return 'interrupted'
}

export function buildGuardSnapshot(input: {
  state: TippyGuardControllerState
  sample: ResourceSample
  childProcesses?: number | null
  now?: Date
}): { state: TippyGuardControllerState; snapshot: TippyGuardSnapshot } {
  const now = input.now ?? new Date()
  const effective = resolveGuardEffectiveProfile(input.state.profile, input.sample)
  const limits = limitsForProfile(toResourceProfile(effective))
  const critical = detectCriticalPressure(input.sample)
  const stepped = stepResourceMonitor(input.state.resource, input.sample, {
    suspendAt: limits.suspendAt,
    resumeAt: limits.resumeAt,
    criticalReasons: critical,
  })
  let emergencyActive = input.state.emergencyActive || input.state.crashRecovery
  let lastEmergency = input.state.lastEmergency
  if (stepped.decision.criticalPressure && !emergencyActive) {
    emergencyActive = true
    lastEmergency = buildEmergencyEvent({
      level: 'critical',
      issue: `Tippy Guard stopped intensive work (${stepped.decision.reasons.join(', ') || 'critical_pressure'}).`,
      projectId: null,
      projectName: null,
      stage: null,
      lastVerifiedProgress: null,
      checkpointExists: true,
      sourceRecordingStatus: 'unknown',
      at: now.toISOString(),
    })
  }
  const level = levelFromDecision({
    crashRecovery: input.state.crashRecovery,
    emergencyActive,
    decision: stepped.decision,
    sample: input.sample,
  })
  const measured =
    input.sample.cpuPercent !== null && input.sample.memoryPercent !== null
  const vramFreeMb =
    input.sample.vramTotalMb !== null && input.sample.vramUsedMb !== null
      ? Math.max(0, input.sample.vramTotalMb - input.sample.vramUsedMb)
      : null
  const intensiveBlocked =
    level === 'critical' ||
    level === 'crash_recovery' ||
    level === 'high' ||
    effective === 'streaming_safe' ||
    effective === 'lightweight'
  const processingAllowed = !intensiveBlocked && stepped.decision.phase === 'running'
  const snapshot: TippyGuardSnapshot = {
    schemaVersion: TIPPY_GUARD_SCHEMA,
    policy: TIPPY_GUARD_POLICY,
    profile: input.state.profile,
    effectiveProfile: effective,
    level,
    obsActive: input.sample.streaming || input.sample.recording,
    processingAllowed,
    intensiveBlocked,
    emergencyActive,
    lastHeartbeatAt: now.toISOString(),
    telemetry: {
      cpuPercent: input.sample.cpuPercent,
      ramPercent: input.sample.memoryPercent,
      commitPercent: null,
      gpuUtilPercent: input.sample.gpuUtilPercent,
      vramFreeMb,
      childProcesses: input.childProcesses ?? null,
      measured,
    },
    message: messageForLevel(level, stepped.decision.reasons),
    decision: stepped.decision,
  }
  return {
    state: {
      resource: stepped.state,
      profile: input.state.profile,
      crashRecovery: input.state.crashRecovery,
      emergencyActive,
      lastEmergency,
      lastHeartbeatAt: snapshot.lastHeartbeatAt,
    },
    snapshot,
  }
}

export function buildEmergencyEvent(input: {
  at: string
  level: 'critical' | 'crash_recovery'
  issue: string
  projectId: string | null
  projectName: string | null
  stage: TippyJobStage | null
  lastVerifiedProgress: string | null
  checkpointExists: boolean
  sourceRecordingStatus: TippyEmergencyEvent['sourceRecordingStatus']
}): TippyEmergencyEvent {
  return {
    schemaVersion: TIPPY_GUARD_SCHEMA,
    at: input.at,
    level: input.level,
    issue: input.issue,
    projectId: input.projectId,
    projectName: input.projectName,
    stage: input.stage,
    lastVerifiedProgress: input.lastVerifiedProgress,
    processingStopped: true,
    checkpointExists: input.checkpointExists,
    sourceRecordingStatus: input.sourceRecordingStatus,
    suggestedActions: [
      'Leave Tippy Guard in Lightweight or Streaming Safe until the PC is calm.',
      'Do not re-import multi-dozen-GB recordings until Guard accepts intensive work.',
      'Resume only manually after reviewing Activity Center.',
    ],
    resumeAvailable: false,
  }
}

export function acknowledgeEmergency(
  state: TippyGuardControllerState,
): TippyGuardControllerState {
  return {
    ...state,
    emergencyActive: state.crashRecovery ? true : false,
    lastEmergency: state.lastEmergency,
  }
}

export function clearCrashRecovery(state: TippyGuardControllerState): TippyGuardControllerState {
  return {
    ...state,
    crashRecovery: false,
    emergencyActive: false,
  }
}

/** Simulated backend emergency stop result for unit tests (no real processes). */
export function simulateEmergencyStop(input: {
  state: TippyGuardControllerState
  issue: string
  now?: Date
}): {
  state: TippyGuardControllerState
  event: TippyEmergencyEvent
} {
  const at = (input.now ?? new Date()).toISOString()
  const event = buildEmergencyEvent({
    at,
    level: input.state.crashRecovery ? 'crash_recovery' : 'critical',
    issue: input.issue,
    projectId: null,
    projectName: null,
    stage: null,
    lastVerifiedProgress: null,
    checkpointExists: true,
    sourceRecordingStatus: 'unknown',
  })
  return {
    state: {
      ...input.state,
      crashRecovery: true,
      emergencyActive: true,
      lastEmergency: event,
      lastHeartbeatAt: at,
    },
    event,
  }
}

export function heartbeatStale(input: {
  lastHeartbeatAt: string | null
  nowMs: number
  stage: TippyJobStage
}): boolean {
  if (!input.lastHeartbeatAt) return true
  const last = Date.parse(input.lastHeartbeatAt)
  if (!Number.isFinite(last)) return true
  const timeoutMs = input.stage === 'transcription' || input.stage === 'proxy' ? 15 * 60_000 : 3 * 60_000
  return input.nowMs - last > timeoutMs
}

function messageForLevel(level: TippyGuardLevel, reasons: string[]): string {
  switch (level) {
    case 'crash_recovery':
      return 'Tippy recovered from an unexpected stop. Intensive work stays paused until you resume.'
    case 'critical':
      return `Tippy Guard emergency stop (${reasons.join(', ') || 'critical'}).`
    case 'high':
      return `Intensive work deferred (${reasons.join(', ') || 'pressure'}).`
    case 'elevated':
      return 'Host load is elevated. Tippy is reducing new heavy work.'
    default:
      return 'Tippy Guard normal.'
  }
}
