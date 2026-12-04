import { expect, test } from 'vitest'
import { planDesktopJob } from './sidecarPlan'

const request = {
  enabled: true,
  paths: {
    nodePath: 'node',
    scannerCli: 'E:/tippy-vod-codex-integration/services/tippy-vod-scanner/src/cli.ts',
    workDir: 'E:/tippy-output',
  },
  ownerId: 'creator',
  filePath: 'E:/recordings/local.mp4',
  authorized: true,
  audioTrack: 1,
  mode: 'balanced' as const,
  activity: { processDetected: false, streaming: false, recording: false, droppedFrames: null, laggedFrames: null },
}

test('uses the existing offline scanner job with stable resume options', () => {
  const result = planDesktopJob(request)
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.run.argv.slice(3)).toEqual([
    'job', '--file', request.filePath, '--out', request.paths.workDir, '--owner', request.ownerId,
    '--desktop-local', 'true', '--consent', 'creator_authorized_local_file', '--audio-track', '1',
  ])
})

test('live processing mode requests economical lightweight nomination', () => {
  const result = planDesktopJob({ ...request, mode: 'live' })
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.run.argv.slice(3)).toEqual([
    'job', '--file', request.filePath, '--out', request.paths.workDir, '--owner', request.ownerId,
    '--desktop-local', 'true', '--consent', 'creator_authorized_local_file', '--audio-track', '1',
    '--lightweight', 'true',
  ])
})

test('rejects unapproved files, output inside recordings and active capture', () => {
  expect(planDesktopJob({ ...request, authorized: false })).toEqual({ ok: false, reason: 'not_authorized' })
  expect(planDesktopJob({ ...request, paths: { ...request.paths, workDir: 'E:/recordings/jobs' } }))
    .toEqual({ ok: false, reason: 'output_inside_source' })
  expect(planDesktopJob({ ...request, activity: { ...request.activity, recording: true } }))
    .toEqual({ ok: false, reason: 'resources_suspended' })
})

test('balanced mode forwards content-profile for Phase 3 local intelligence', () => {
  const result = planDesktopJob({ ...request, contentProfile: 'educational' })
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.run.argv.slice(3)).toContain('--content-profile')
  expect(result.run.argv.slice(3)).toContain('educational')
  expect(result.run.argv.slice(3)).not.toContain('--lightweight')
})

test('Tippy AI Enhanced requires evidence consent and forwards claude-mock', () => {
  expect(planDesktopJob({ ...request, claudeMock: true, evidenceShareConsent: false }))
    .toEqual({ ok: false, reason: 'evidence_consent_required' })
  const result = planDesktopJob({
    ...request,
    contentProfile: 'reaction',
    claudeMock: true,
    evidenceShareConsent: true,
  })
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.run.argv.slice(3)).toContain('--claude-mock')
  expect(result.run.argv.slice(3)).toContain('true')
})
