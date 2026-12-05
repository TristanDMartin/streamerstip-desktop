import assert from 'node:assert/strict'
import { test } from 'vitest'
import { evaluateStreamReadyCapture } from './streamReady'

test('StreamReady-aligned clipping readiness passes on a local armed OBS session', () => {
  const report = evaluateStreamReadyCapture({
    host: '127.0.0.1',
    connected: true,
    obsVersion: '32.0.4',
    replayActive: true,
    diskState: 'ok',
    diskFreeMb: 4096,
    streaming: false,
    recording: false,
    usesInstantReplay: true,
  })
  assert.equal(report.readyForClipping, true)
  assert.equal(report.findings.some((finding) => finding.id === 'tippy.instant_replay' && finding.status === 'PASS'), true)
})

test('replay off fails readiness while active broadcast stays informational', () => {
  const report = evaluateStreamReadyCapture({
    host: '127.0.0.1',
    connected: true,
    obsVersion: '32.0.4',
    replayActive: false,
    diskState: 'ok',
    diskFreeMb: 4096,
    streaming: true,
    recording: false,
    usesInstantReplay: true,
  })
  assert.equal(report.readyForClipping, false)
  assert.equal(report.findings.find((finding) => finding.id === 'tippy.instant_replay')?.status, 'FAIL')
  assert.equal(report.findings.find((finding) => finding.id === 'tippy.broadcast_safety')?.status, 'PASS')
})

test('TikTok dual-app encoder split stays NOT_TESTED unless declared', () => {
  const idle = evaluateStreamReadyCapture({
    host: '127.0.0.1',
    connected: true,
    obsVersion: '32.0.4',
    replayActive: true,
    diskState: 'ok',
    diskFreeMb: 4096,
    streaming: false,
    recording: false,
    usesInstantReplay: true,
  })
  assert.equal(idle.findings.find((finding) => finding.id === 'setup.encoder_split')?.status, 'NOT_TESTED')
  const tiktok = evaluateStreamReadyCapture({
    host: '127.0.0.1',
    connected: true,
    obsVersion: '32.0.4',
    replayActive: true,
    diskState: 'ok',
    diskFreeMb: 4096,
    streaming: false,
    recording: false,
    usesInstantReplay: true,
    tiktokLiveStudioRunning: true,
  })
  assert.equal(tiktok.findings.find((finding) => finding.id === 'setup.encoder_split')?.status, 'WARN')
})
