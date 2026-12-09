import {
  RESUME_AT,
  SUSPEND_AT,
  type ResourceSample,
  type ResourceThresholds,
} from './resourceMonitor'
import type { ProcessingMode } from './scheduler'

/** Creator-facing resource profiles. Every profile keeps safety protections. */
export const RESOURCE_PROFILES = [
  'automatic',
  'streaming_safe',
  'lightweight',
  'balanced',
  'high_performance',
] as const

export type ResourceProfile = (typeof RESOURCE_PROFILES)[number]

export const RESOURCE_PROFILE_LABELS: Record<ResourceProfile, string> = {
  automatic: 'Automatic',
  streaming_safe: 'Streaming Safe',
  lightweight: 'Lightweight',
  balanced: 'Balanced',
  high_performance: 'High Performance',
}

/** Host critical floor. memoryPercent aligned to Rust `classify_pressure` (92) — stricter than prior 95. */
export const CRITICAL_PRESSURE = {
  cpuPercent: 98,
  memoryPercent: 92,
  vramFreeMb: 512,
} as const

export interface ProfileLimits {
  maxParallelJobs: number
  ffmpegThreads: number
  processingMode: ProcessingMode
  allowCudaTranscription: boolean
  allowGpuRender: boolean
  suspendAt: ResourceThresholds
  resumeAt: ResourceThresholds
}

const LIGHTWEIGHT_SUSPEND = {
  ...SUSPEND_AT,
  cpuPercent: 70,
  memoryPercent: 80,
  gpuUtilPercent: 70,
  vramFreeMb: 3072,
  encoderUtilPercent: 50,
} as const

const LIGHTWEIGHT_RESUME = {
  ...RESUME_AT,
  cpuPercent: 55,
  memoryPercent: 65,
  gpuUtilPercent: 45,
  vramFreeMb: 4096,
  encoderUtilPercent: 30,
} as const

const HIGH_SUSPEND = {
  ...SUSPEND_AT,
  cpuPercent: 92,
  memoryPercent: 93,
  gpuUtilPercent: 92,
  vramFreeMb: 1536,
} as const

const HIGH_RESUME = {
  ...RESUME_AT,
  cpuPercent: 78,
  memoryPercent: 80,
  gpuUtilPercent: 70,
  vramFreeMb: 2560,
} as const

export function isResourceProfile(value: string): value is ResourceProfile {
  return (RESOURCE_PROFILES as readonly string[]).includes(value)
}

export function resolveEffectiveProfile(
  requested: ResourceProfile,
  sample: Pick<ResourceSample, 'streaming' | 'recording'>,
): ResourceProfile {
  if (requested === 'streaming_safe') return 'streaming_safe'
  if (requested !== 'automatic') return requested
  if (sample.streaming || sample.recording) return 'streaming_safe'
  return 'balanced'
}

export function limitsForProfile(profile: ResourceProfile): ProfileLimits {
  switch (profile) {
    case 'streaming_safe':
    case 'lightweight':
    case 'automatic':
      return {
        maxParallelJobs: 1,
        ffmpegThreads: 1,
        processingMode: 'live',
        allowCudaTranscription: false,
        allowGpuRender: false,
        suspendAt: LIGHTWEIGHT_SUSPEND,
        resumeAt: LIGHTWEIGHT_RESUME,
      }
    case 'high_performance':
      return {
        maxParallelJobs: 2,
        ffmpegThreads: 2,
        processingMode: 'performance',
        allowCudaTranscription: true,
        allowGpuRender: true,
        suspendAt: HIGH_SUSPEND,
        resumeAt: HIGH_RESUME,
      }
    case 'balanced':
    default:
      return {
        maxParallelJobs: 2,
        ffmpegThreads: 2,
        processingMode: 'balanced',
        allowCudaTranscription: true,
        allowGpuRender: true,
        suspendAt: SUSPEND_AT,
        resumeAt: RESUME_AT,
      }
  }
}

export function detectCriticalPressure(sample: ResourceSample): string[] {
  const reasons: string[] = []
  if (sample.cpuPercent !== null && sample.cpuPercent >= CRITICAL_PRESSURE.cpuPercent) {
    reasons.push('critical_cpu')
  }
  if (sample.memoryPercent !== null && sample.memoryPercent >= CRITICAL_PRESSURE.memoryPercent) {
    reasons.push('critical_memory')
  }
  if (
    sample.vramTotalMb !== null &&
    sample.vramUsedMb !== null &&
    sample.vramTotalMb - sample.vramUsedMb < CRITICAL_PRESSURE.vramFreeMb
  ) {
    reasons.push('critical_vram')
  }
  return reasons
}

export function preferredStartupProfile(): ResourceProfile {
  const raw = (
    typeof process !== 'undefined' ? process.env.TIPPY_RESOURCE_PROFILE : undefined
  )
    ?.trim()
    .toLowerCase()
  if (raw && isResourceProfile(raw)) return raw
  if (
    typeof process !== 'undefined' &&
    (process.env.TIPPY_SAFE_STARTUP === '1' || process.env.TIPPY_SAFE_STARTUP === 'true')
  ) {
    return 'lightweight'
  }
  return 'automatic'
}
