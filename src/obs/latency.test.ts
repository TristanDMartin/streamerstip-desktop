import assert from 'node:assert/strict'
import { test } from 'vitest'
import { compensateClipWindow, clampLatencyMs } from './latency'

test('latency compensation shifts the clip window earlier', () => {
  const window = compensateClipWindow({
    triggerTimestamp: 100_000,
    replayLengthSeconds: 30,
    latencyMs: 2500,
  })
  assert.equal(window.latencyMs, 2500)
  assert.equal(window.clipEndTimestamp, 97_500)
  assert.equal(window.clipStartTimestamp, 67_500)
})

test('latency clamps to a safe range', () => {
  assert.equal(clampLatencyMs(-20), 0)
  assert.equal(clampLatencyMs(20_000), 15_000)
  assert.equal(clampLatencyMs(Number.NaN), 0)
})
