import { DEFAULT_REPLAY_SECONDS, MAX_MOMENT_SECONDS } from './constants'

export const DEFAULT_CHAT_LATENCY_MS = 2500
export const MAX_LATENCY_MS = 15_000

export interface CompensatedClipWindow {
  triggerTimestamp: number
  clipStartTimestamp: number
  clipEndTimestamp: number
  latencyMs: number
  replayLengthSeconds: number
}

export function clampLatencyMs(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(MAX_LATENCY_MS, Math.max(0, Math.round(value)))
}

export function clampReplaySeconds(seconds: number): number {
  if (!Number.isFinite(seconds)) return DEFAULT_REPLAY_SECONDS
  return Math.min(MAX_MOMENT_SECONDS, Math.max(5, Math.round(seconds)))
}

/**
 * Shift the saved replay window earlier by the monitored chat/OBS latency so
 * the clipped range covers the moment that actually triggered the save.
 */
export function compensateClipWindow(input: {
  triggerTimestamp: number
  replayLengthSeconds: number
  latencyMs?: number
}): CompensatedClipWindow {
  const latencyMs = clampLatencyMs(input.latencyMs ?? 0)
  const replayLengthSeconds = clampReplaySeconds(input.replayLengthSeconds)
  const clipEndTimestamp = input.triggerTimestamp - latencyMs
  const clipStartTimestamp = clipEndTimestamp - replayLengthSeconds * 1000
  return {
    triggerTimestamp: input.triggerTimestamp,
    clipStartTimestamp,
    clipEndTimestamp,
    latencyMs,
    replayLengthSeconds,
  }
}
