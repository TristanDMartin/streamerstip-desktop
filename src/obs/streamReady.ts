/**
 * StreamReady-aligned capture readiness findings for Tippy Studio.
 * Mirrors TristanDMartin/Streamready finding statuses without embedding a second app.
 * Source inspected via GitHub (not present at E:\Streamready on this workstation).
 */

export const STREAMREADY_FINDING_STATUSES = [
  'PASS',
  'WARN',
  'FAIL',
  'NOT_TESTED',
  'UNSUPPORTED',
] as const

export type StreamReadyFindingStatus = (typeof STREAMREADY_FINDING_STATUSES)[number]

export interface StreamReadyFinding {
  id: string
  category: string
  status: StreamReadyFindingStatus
  summary: string
  detail: string
}

export interface StreamReadyCaptureInput {
  host: string | null
  connected: boolean
  obsVersion: string | null
  replayActive: boolean | null
  diskState: 'ok' | 'low' | 'unknown'
  diskFreeMb: number | null
  streaming: boolean | null
  recording: boolean | null
  /** Tippy live clipping requires Instant Replay / replay buffer. */
  usesInstantReplay: boolean
  tiktokLiveStudioRunning?: boolean
}

export interface StreamReadyCaptureReport {
  readyForClipping: boolean
  findings: StreamReadyFinding[]
}

export function evaluateStreamReadyCapture(input: StreamReadyCaptureInput): StreamReadyCaptureReport {
  const findings: StreamReadyFinding[] = [
    localHostFinding(input.host),
    connectionFinding(input.connected, input.obsVersion),
    instantReplayFinding(input.replayActive, input.usesInstantReplay),
    diskFinding(input.diskState, input.diskFreeMb),
    activeBroadcastFinding(input.streaming, input.recording),
    encoderSplitFinding(input.tiktokLiveStudioRunning === true),
  ]
  const blocking = findings.filter((finding) =>
    finding.status === 'FAIL'
    && (finding.id === 'tippy.local_host'
      || finding.id === 'tippy.obs_connected'
      || finding.id === 'tippy.instant_replay'
      || finding.id === 'tippy.disk'),
  )
  return { readyForClipping: blocking.length === 0, findings }
}

function isLocalHost(host: string): boolean {
  const normalized = host.trim().toLowerCase()
  return normalized === '127.0.0.1' || normalized === 'localhost' || normalized === '::1'
}

function localHostFinding(host: string | null): StreamReadyFinding {
  if (host === null) {
    return {
      id: 'tippy.local_host',
      category: 'safety',
      status: 'NOT_TESTED',
      summary: 'OBS host not connected yet.',
      detail: 'Connect to OBS on this PC.',
    }
  }
  if (isLocalHost(host)) {
    return {
      id: 'tippy.local_host',
      category: 'safety',
      status: 'PASS',
      summary: 'OBS is on this PC.',
      detail: host,
    }
  }
  return {
    id: 'tippy.local_host',
    category: 'safety',
    status: 'FAIL',
    summary: 'OBS host is not this PC.',
    detail: host,
  }
}

function connectionFinding(connected: boolean, obsVersion: string | null): StreamReadyFinding {
  if (connected && obsVersion) {
    return {
      id: 'tippy.obs_connected',
      category: 'connection',
      status: 'PASS',
      summary: 'OBS WebSocket authenticated.',
      detail: `OBS ${obsVersion}`,
    }
  }
  return {
    id: 'tippy.obs_connected',
    category: 'connection',
    status: 'FAIL',
    summary: 'OBS WebSocket is not authenticated.',
    detail: 'Connect with the OBS password.',
  }
}

function instantReplayFinding(
  replayActive: boolean | null,
  usesInstantReplay: boolean,
): StreamReadyFinding {
  if (replayActive === null) {
    return {
      id: 'tippy.instant_replay',
      category: 'performance',
      status: 'UNSUPPORTED',
      summary: 'Replay buffer state is unsupported until OBS is connected.',
      detail: 'GetReplayBufferStatus has not run yet.',
    }
  }
  if (replayActive && usesInstantReplay) {
    return {
      id: 'tippy.instant_replay',
      category: 'performance',
      status: 'PASS',
      summary: 'Replay buffer is on for Tippy live clipping.',
      detail: 'Instant Replay is enabled and Tippy uses it for SaveReplayBuffer only.',
    }
  }
  if (replayActive && !usesInstantReplay) {
    return {
      id: 'tippy.instant_replay',
      category: 'performance',
      status: 'WARN',
      summary: 'Replay buffer is enabled and uses GPU/CPU.',
      detail: 'Turn it off in OBS if you are not clipping, or keep it on for Tippy Instant Replay.',
    }
  }
  return {
    id: 'tippy.instant_replay',
    category: 'performance',
    status: 'FAIL',
    summary: 'Replay buffer is off.',
    detail: 'Start the replay buffer in OBS, or confirm Tippy may start it.',
  }
}

function diskFinding(diskState: 'ok' | 'low' | 'unknown', diskFreeMb: number | null): StreamReadyFinding {
  if (diskState === 'low') {
    return {
      id: 'tippy.disk',
      category: 'storage',
      status: 'FAIL',
      summary: 'Recording drive is low on space.',
      detail: diskFreeMb === null ? 'Low disk' : `${Math.round(diskFreeMb)} MB free`,
    }
  }
  if (diskState === 'ok') {
    return {
      id: 'tippy.disk',
      category: 'storage',
      status: 'PASS',
      summary: 'Recording drive has space.',
      detail: diskFreeMb === null ? 'Disk OK' : `${Math.round(diskFreeMb)} MB free`,
    }
  }
  return {
    id: 'tippy.disk',
    category: 'storage',
    status: 'UNSUPPORTED',
    summary: 'Disk space is not reported yet.',
    detail: 'Unknown free space does not block clipping.',
  }
}

function activeBroadcastFinding(
  streaming: boolean | null,
  recording: boolean | null,
): StreamReadyFinding {
  if (streaming === null && recording === null) {
    return {
      id: 'tippy.broadcast_safety',
      category: 'safety',
      status: 'NOT_TESTED',
      summary: 'Stream/record state not sampled yet.',
      detail: 'Tippy never sends StartStream, StopStream, StartRecord, or StopRecord.',
    }
  }
  if (streaming || recording) {
    return {
      id: 'tippy.broadcast_safety',
      category: 'safety',
      status: 'PASS',
      summary: 'Active stream/record detected. Tippy will only save the replay buffer.',
      detail: `streaming=${Boolean(streaming)}; recording=${Boolean(recording)}. StreamReady-aligned safety: no stream/record commands.`,
    }
  }
  return {
    id: 'tippy.broadcast_safety',
    category: 'safety',
    status: 'PASS',
    summary: 'No active stream or recording owned by Tippy.',
    detail: 'Clipping still uses SaveReplayBuffer only.',
  }
}

function encoderSplitFinding(tiktokLiveStudioRunning: boolean): StreamReadyFinding {
  if (!tiktokLiveStudioRunning) {
    return {
      id: 'setup.encoder_split',
      category: 'performance',
      status: 'NOT_TESTED',
      summary: 'Encoder split was not tested because TikTok Live Studio is not in use.',
      detail: 'StreamReady does not control TikTok. Tippy does not invent encoder settings.',
    }
  }
  return {
    id: 'setup.encoder_split',
    category: 'performance',
    status: 'WARN',
    summary: 'TikTok Live Studio is marked running. Prefer NVENC in OBS and x264 in TikTok.',
    detail: 'Tippy does not change encoder settings. StreamReady does not control TikTok.',
  }
}
