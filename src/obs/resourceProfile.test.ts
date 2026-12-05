import assert from 'node:assert/strict'
import { test } from 'vitest'
import {
  CRITICAL_PRESSURE,
  detectCriticalPressure,
  limitsForProfile,
  resolveEffectiveProfile,
  RESOURCE_PROFILE_LABELS,
} from './resourceProfile'
import {
  RESOURCE_COOLDOWN_MS,
  initialResourceState,
  stepResourceMonitor,
  type ResourceSample,
} from './resourceMonitor'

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

test('profile names stay creator-facing and keep safety floors', () => {
  assert.equal(RESOURCE_PROFILE_LABELS.automatic, 'Automatic')
  assert.equal(RESOURCE_PROFILE_LABELS.streaming_safe, 'Streaming Safe')
  assert.equal(RESOURCE_PROFILE_LABELS.lightweight, 'Lightweight')
  assert.equal(RESOURCE_PROFILE_LABELS.balanced, 'Balanced')
  assert.equal(RESOURCE_PROFILE_LABELS.high_performance, 'High Performance')
  assert.equal(limitsForProfile('lightweight').maxParallelJobs, 1)
  assert.equal(limitsForProfile('streaming_safe').maxParallelJobs, 1)
  assert.equal(limitsForProfile('high_performance').maxParallelJobs, 2)
  assert.ok(limitsForProfile('high_performance').suspendAt.cpuPercent < 100)
})

test('automatic chooses Streaming Safe while OBS is streaming or recording', () => {
  assert.equal(
    resolveEffectiveProfile('automatic', { streaming: true, recording: false }),
    'streaming_safe',
  )
  assert.equal(
    resolveEffectiveProfile('automatic', { streaming: false, recording: true }),
    'streaming_safe',
  )
  assert.equal(
    resolveEffectiveProfile('automatic', { streaming: false, recording: false }),
    'balanced',
  )
  assert.equal(
    resolveEffectiveProfile('high_performance', { streaming: true, recording: false }),
    'high_performance',
  )
  assert.equal(RESOURCE_PROFILE_LABELS.streaming_safe, 'Streaming Safe')
  assert.equal(limitsForProfile('streaming_safe').maxParallelJobs, 1)
})

test('critical pressure suspends and requires a calm cooldown before resume', () => {
  const critical = detectCriticalPressure(sample({
    memoryPercent: CRITICAL_PRESSURE.memoryPercent,
    cpuPercent: CRITICAL_PRESSURE.cpuPercent,
  }))
  assert.deepEqual(critical.sort(), ['critical_cpu', 'critical_memory'])
  const first = stepResourceMonitor(
    initialResourceState(),
    sample({ atMs: 0 }),
    { criticalReasons: critical },
  )
  assert.equal(first.decision.suspendProcessing, true)
  assert.equal(first.decision.criticalPressure, true)
  const calm = stepResourceMonitor(
    first.state,
    sample({ atMs: RESOURCE_COOLDOWN_MS }),
    { criticalReasons: [] },
  )
  assert.equal(calm.decision.phase, 'suspended')
  const resumed = stepResourceMonitor(
    calm.state,
    sample({ atMs: RESOURCE_COOLDOWN_MS * 2 }),
    { criticalReasons: [] },
  )
  assert.equal(resumed.decision.phase, 'running')
  assert.equal(resumed.decision.criticalPressure, false)
})
