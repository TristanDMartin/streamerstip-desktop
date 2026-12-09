import assert from 'node:assert/strict'
import { test } from 'vitest'
import type { ResourceSample } from './resourceMonitor'
import {
  CANONICAL_IMPORT_STAGES,
  DEFAULT_IMPORT_STAGES,
  acknowledgeEmergency,
  buildGuardSnapshot,
  clearCrashRecovery,
  heartbeatStale,
  importIncludesFullProxy,
  initialGuardState,
  isIntensiveImportJob,
  shouldDeferIntensiveImport,
  simulateEmergencyStop,
  stageFromJobType,
} from './tippyGuard'
import { RESOURCE_COOLDOWN_MS } from './resourceMonitor'

function sample(overrides: Partial<ResourceSample> = {}): ResourceSample {
  return {
    atMs: 0,
    cpuPercent: 20,
    memoryPercent: 40,
    obsCpuPercent: 10,
    gpuUtilPercent: 15,
    vramTotalMb: 12288,
    vramUsedMb: 1024,
    encoderUtilPercent: 5,
    encoderSessions: 0,
    averageFrameRenderTimeMs: 8,
    outputCongestion: 0,
    activeFps: 60,
    streaming: false,
    recording: false,
    obsProcessDetected: false,
    droppedFrames: 0,
    laggedFrames: 0,
    renderLagFrames: 0,
    encodingLagFrames: 0,
    networkDroppedFrames: 0,
    ...overrides,
  }
}

test('default import excludes full proxy; size alone does not defer', () => {
  assert.equal(importIncludesFullProxy(DEFAULT_IMPORT_STAGES), false)
  assert.deepEqual([...DEFAULT_IMPORT_STAGES], ['probe_media', 'create_thumbnail'])
  assert.equal(importIncludesFullProxy([...DEFAULT_IMPORT_STAGES, 'create_proxy']), true)
  assert.equal(shouldDeferIntensiveImport(40_000_000_000), false)
  assert.equal(isIntensiveImportJob('create_proxy'), true)
  assert.equal(isIntensiveImportJob('create_preview_window'), true)
  assert.equal(isIntensiveImportJob('extract_audio'), true)
  assert.equal(isIntensiveImportJob('probe_media'), false)
  assert.equal(stageFromJobType('create_proxy'), 'proxy')
})

test('canonical import is one scanner job without scout or duplicate asr', () => {
  assert.equal(importIncludesFullProxy(CANONICAL_IMPORT_STAGES), false)
  const stages: string[] = [...CANONICAL_IMPORT_STAGES]
  assert.ok(stages.includes('canonical_vod_job'))
  assert.equal(stages.includes('scout_moments'), false)
  assert.equal(stages.includes('transcribe_media'), false)
  assert.equal(isIntensiveImportJob('canonical_vod_job'), true)
  assert.equal(stageFromJobType('canonical_vod_job'), 'visual_nomination')
})

test('simulated critical telemetry triggers emergency stop without UI confirm', () => {
  // Warm the monitor from suspended/not_measured into a running baseline.
  let state = initialGuardState('balanced')
  let snapshot
  ;({ state, snapshot } = buildGuardSnapshot({
    state,
    sample: sample({ atMs: 0 }),
    now: new Date('2026-12-05T20:00:00Z'),
  }))
  ;({ state, snapshot } = buildGuardSnapshot({
    state,
    sample: sample({ atMs: RESOURCE_COOLDOWN_MS }),
    now: new Date('2026-12-05T20:00:20Z'),
  }))
  assert.equal(snapshot.level, 'normal')
  assert.equal(snapshot.emergencyActive, false)

  ;({ state, snapshot } = buildGuardSnapshot({
    state,
    sample: sample({
      atMs: RESOURCE_COOLDOWN_MS + 1_000,
      cpuPercent: 99,
      memoryPercent: 96,
      vramUsedMb: 12000,
    }),
    now: new Date('2026-12-05T20:00:21Z'),
  }))
  assert.equal(snapshot.level, 'critical')
  assert.equal(snapshot.emergencyActive, true)
  assert.equal(snapshot.processingAllowed, false)
  assert.equal(snapshot.intensiveBlocked, true)
  assert.ok(state.lastEmergency)
  assert.equal(state.lastEmergency?.resumeAvailable, false)
  assert.equal(state.lastEmergency?.processingStopped, true)
})

test('automatic becomes streaming_safe while OBS is live', () => {
  const { snapshot } = buildGuardSnapshot({
    state: initialGuardState('automatic'),
    sample: sample({ streaming: true }),
  })
  assert.equal(snapshot.effectiveProfile, 'streaming_safe')
  assert.equal(snapshot.obsActive, true)
  assert.equal(snapshot.intensiveBlocked, true)
})

test('crash recovery blocks resume until cleared', () => {
  const started = initialGuardState('automatic', true)
  const { snapshot } = buildGuardSnapshot({
    state: started,
    sample: sample({ cpuPercent: 10, memoryPercent: 20 }),
  })
  assert.equal(snapshot.level, 'crash_recovery')
  assert.equal(snapshot.processingAllowed, false)
  const cleared = clearCrashRecovery(acknowledgeEmergency(started))
  const next = buildGuardSnapshot({
    state: cleared,
    sample: sample({ atMs: RESOURCE_COOLDOWN_MS, cpuPercent: 10, memoryPercent: 20 }),
  })
  // After clear + calm sample from suspended initial state, still needs cooldown path;
  // level must not stay crash_recovery.
  assert.notEqual(next.snapshot.level, 'crash_recovery')
})

test('simulateEmergencyStop is UI-independent and blocks resume', () => {
  const { event, state } = simulateEmergencyStop({
    state: initialGuardState('balanced'),
    issue: 'simulated critical pressure',
    now: new Date('2026-12-05T21:00:00Z'),
  })
  assert.equal(event.processingStopped, true)
  assert.equal(event.resumeAvailable, false)
  assert.equal(state.emergencyActive, true)
  assert.equal(state.crashRecovery, true)
})

test('stage heartbeat timeout is longer for proxy/transcription', () => {
  const now = Date.parse('2026-12-05T20:20:00Z')
  assert.equal(
    heartbeatStale({
      lastHeartbeatAt: '2026-12-05T20:00:00Z',
      nowMs: now,
      stage: 'probing',
    }),
    true,
  )
  assert.equal(
    heartbeatStale({
      lastHeartbeatAt: '2026-12-05T20:10:00Z',
      nowMs: now,
      stage: 'proxy',
    }),
    false,
  )
})
