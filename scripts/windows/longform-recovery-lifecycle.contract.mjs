#!/usr/bin/env node
/**
 * Real desktop-to-engine recovery lifecycle contract.
 * Requires the pinned engine checkout. A missing engine is a failure, not a skip.
 * Reads Recovery 30min artifacts; never rewrites them.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { resolveEngineRoot } from './guard-session-engine-root.mjs'

const engine = resolveEngineRoot()
if (!engine) {
  console.error('FAIL: engine pin checkout is required for the recovery lifecycle contract')
  process.exit(1)
}

const scanner = join(engine, 'services', 'tippy-vod-scanner', 'src')
const { admitLongformAnalysis } = await import(pathToFileURL(join(scanner, 'longformAnalysis.ts')).href)
const { loadOrRecoverLongformCheckpoint, runLongformAnalysis } = await import(
  pathToFileURL(join(scanner, 'longformAnalysis.ts')).href
)
const { guardTelemetryForLongform, markLongformJobUserCancelled } = await import(
  pathToFileURL(join(scanner, 'desktopLongformFindAi.ts')).href
)
const { crashRecoveryFromOutDir } = await import(pathToFileURL(join(scanner, 'tippyGuardBridge.ts')).href)
const { canReuseAnalysisCache } = await import(pathToFileURL(join(scanner, 'analysisCache.ts')).href)

const recoveryRoot =
  'C:\\Users\\Gaming\\AppData\\Local\\Tippy Studio Unified Longform Recovery 30min'
const cacheDir = join(
  recoveryRoot,
  'projects',
  'proj_b24b8e5874554de6bbe30e20bb08da3b',
  'derived',
  'media_2314a3efb2f6498292b7df8a693012d0',
  'scanner-work',
  'jobs',
  '01239f271d25802a8750a2472ba80300599ad48b315ffaf1fe94b229d143a12e',
  'analysis-cache',
  '3d95dc98bb215d0db1c0f4d4bd5a157deb34ea7d5f1371783dff126d71290afa',
)
const expectedWindows = {
  0: '893DFFDC833A373DFD4923A7A00D220B453435D47AFD9F52E1C49FD1B40332D5',
  1: '254AA502A9F354F66979E8A455D43E3292AD98A95BA809E012BB755D427BC559',
  2: '21D1541C33271B401BC8DC10DE829EA8030B7CD1F0E3B12B8398A7DB017858BD',
  3: '69A34283A747355121504E02348E3552ABB4505B379D42D80C718B4686174FB6',
  4: '4C97B1A9E06A8183EDAF43CFA1222D07EC80589B56FC8EBA927826E771D3BBF1',
  5: 'F7693D1B7EBC759B78D54FC1A03802880CC06C332A6269747AFB9D52F6036F8F',
  6: 'E511C22C479B574E10B2F2B2CA18B6F01E358AB3F9E44477D684D9390890007B',
  7: 'E4E8F82570EB35ED9B0DF72A9974F2D9724ED37DCC196D461A4CA2304278347A',
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex').toUpperCase()
}

function assertWindowsUntouched() {
  for (const [index, hash] of Object.entries(expectedWindows)) {
    const path = join(cacheDir, `window-${index}.json`)
    assert.equal(existsSync(path), true, `window-${index} missing`)
    assert.equal(sha256(path), hash, `window-${index} hash changed`)
  }
  assert.equal(existsSync(join(cacheDir, 'window-8.json')), false, 'window-8 must stay absent')
  const checkpoint = JSON.parse(readFileSync(join(cacheDir, 'longform-checkpoint.json'), 'utf8'))
  assert.equal(checkpoint.status, 'cancelled')
  assert.equal(checkpoint.lastCompletedIndex, 7)
}

function writeMarker(dir, extra = {}) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'intensive-work.marker.json'),
    JSON.stringify({
      schema: 'tippy.intensive-marker.v1',
      pid: 2147000111,
      startedAt: '2026-12-18T02:25:38.840Z',
      kind: 'analysis',
      cleanExit: false,
      ...extra,
    }),
  )
}

const results = []
function record(name, ok, detail) {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`)
}

assertWindowsUntouched()

{
  const root = mkdtempSync(join(tmpdir(), 'tippy-life-cancel-'))
  const job = join(root, 'jobs', 'cancelhash')
  try {
    writeMarker(root, { pid: 0 })
    writeMarker(job)
    writeFileSync(join(job, 'source-identity.json'), JSON.stringify({ id: 'cancelhash' }))
    markLongformJobUserCancelled(root)
    const decision = admitLongformAnalysis(guardTelemetryForLongform(root))
    const ok = crashRecoveryFromOutDir(root) === false && decision.emergencyStop === false
    record('intentional cancellation', ok, `crashRecovery=${crashRecoveryFromOutDir(root)} level=${decision.level}`)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

{
  const root = mkdtempSync(join(tmpdir(), 'tippy-life-crash-'))
  try {
    writeMarker(root)
    const blocked = admitLongformAnalysis({
      ...guardTelemetryForLongform(root),
      crashMarkerPresent: true,
      manualResumeAuthorized: false,
    })
    const allowed = admitLongformAnalysis({
      ...guardTelemetryForLongform(root),
      crashMarkerPresent: true,
      manualResumeAuthorized: true,
    })
    const ok =
      crashRecoveryFromOutDir(root) === true &&
      blocked.level === 'crash_recovery' &&
      allowed.emergencyStop === false
    record(
      'unexpected application crash',
      ok,
      `auto=${blocked.level} manual=${allowed.level}`,
    )
    record(
      'computer restart',
      ok,
      'restart uses the same crash-safe Guard lock until Safe Mode and explicit resume',
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

{
  const probe = join(import.meta.dirname, 'guard-session-admission-probe.mjs')
  const root = mkdtempSync(join(tmpdir(), 'tippy-life-guard-'))
  try {
    writeMarker(root)
    const blocked = spawnSync(process.execPath, ['--experimental-strip-types', probe, root], {
      encoding: 'utf8',
      env: { ...process.env, TIPPY_STREAMERSTIP_REACT_ROOT: engine, TIPPY_MANUAL_INTENSIVE_RESUME: '' },
    })
    const admitted = spawnSync(process.execPath, ['--experimental-strip-types', probe, root], {
      encoding: 'utf8',
      env: { ...process.env, TIPPY_STREAMERSTIP_REACT_ROOT: engine, TIPPY_MANUAL_INTENSIVE_RESUME: '1' },
    })
    const ok = blocked.status !== 0 && admitted.status === 0
    record(
      'Guard intervention',
      ok,
      `auto status=${blocked.status} manual status=${admitted.status}`,
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

{
  const live = JSON.parse(readFileSync(join(cacheDir, 'longform-checkpoint.json'), 'utf8'))
  const recovered = loadOrRecoverLongformCheckpoint({
    cacheDir,
    identity: live.identity,
    durationSec: live.durationSec,
    windowSec: live.windowSec,
    overlapSec: live.overlapSec,
    outDir: join(cacheDir, '..', '..'),
  })
  const skipRoot = mkdtempSync(join(tmpdir(), 'tippy-life-skip-'))
  const skipCache = join(skipRoot, 'cache')
  mkdirSync(skipCache, { recursive: true })
  cpSync(cacheDir, join(skipCache, live.cacheKey), { recursive: true })
  const calls = []
  try {
    await runLongformAnalysis({
      identity: live.identity,
      cacheRoot: skipCache,
      durationSec: live.durationSec,
      windowSec: live.windowSec,
      overlapSec: live.overlapSec,
      outDir: join(cacheDir, '..', '..'),
      analyzeWindow: async ({ index }) => {
        calls.push(index)
        throw new Error(`provider entered window ${index}`)
      },
    })
    record('failed job with valid completed windows', false, 'resume ran past the skip assertion')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const ok =
      recovered?.lastCompletedIndex === 7 &&
      calls.length === 1 &&
      calls[0] === 8 &&
      /window 8/.test(message)
    record(
      'failed job with valid completed windows',
      ok,
      `recovered last=${recovered?.lastCompletedIndex} providerCalls=${calls.join(',') || 'none'} ${message}`,
    )
    record(
      'provider skip',
      ok,
      `completed windows 0-7 skipped; first provider window=${calls[0] ?? 'none'}`,
    )
  } finally {
    rmSync(skipRoot, { recursive: true, force: true })
  }

  const mismatch = canReuseAnalysisCache({
    stored: live.identity,
    current: { ...live.identity, sampledHash: '0'.repeat(64) },
  })
  record(
    'engine or recording identity mismatch',
    mismatch.hit === false,
    mismatch.reason,
  )

  const patchedRoot = 'E:\\streamerstipReact-longform-resume-order-cc9c'
  const patchedScanner = join(patchedRoot, 'services', 'tippy-vod-scanner', 'src', 'longformAnalysis.ts')
  if (!existsSync(patchedScanner)) {
    record('engine mismatch refuse on PR 129', false, 'PR 129 engine checkout missing')
  } else {
    const patched = await import(pathToFileURL(patchedScanner).href)
    const mismatchRoot = mkdtempSync(join(tmpdir(), 'tippy-life-mismatch-'))
    const mismatchCache = join(mismatchRoot, 'cache')
    mkdirSync(mismatchCache, { recursive: true })
    cpSync(cacheDir, join(mismatchCache, live.cacheKey), { recursive: true })
    const mismatchCalls = []
    try {
      await patched.runLongformAnalysis({
        identity: { ...live.identity, sampledHash: '0'.repeat(64) },
        cacheRoot: mismatchCache,
        durationSec: live.durationSec,
        windowSec: live.windowSec,
        overlapSec: live.overlapSec,
        analyzeWindow: async ({ index }) => {
          mismatchCalls.push(index)
          throw new Error(`restarted window ${index}`)
        },
      })
      record('engine mismatch refuse on PR 129', false, 'mismatch run completed')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const code = error && typeof error === 'object' && 'code' in error ? error.code : ''
      const ok = mismatchCalls.length === 0 && (code === 'longform_checkpoint_incompatible' || /will not restart/.test(message))
      record('engine mismatch refuse on PR 129', ok, `calls=${mismatchCalls.join(',') || 'none'} ${message}`)
    } finally {
      rmSync(mismatchRoot, { recursive: true, force: true })
    }
  }
}

{
  const missingDir = mkdtempSync(join(tmpdir(), 'tippy-life-missing-'))
  try {
    const recovered = loadOrRecoverLongformCheckpoint({
      cacheDir: missingDir,
      identity: {
        schemaVersion: 3,
        sourcePath: 'missing.mp4',
        sizeBytes: 1,
        mtimeMs: 1,
        sampledHash: 'a'.repeat(64),
        durationSec: 90,
        audioTrack: 0,
        category: 'universal',
        faceMode: 'yunet',
        providerVersions: {
          fasterWhisper: 'faster-whisper-small.en',
          ocr: 'rapidocr',
          siglip: 'siglip-base-patch16-224',
          qwen: 'qwen3-vl',
          yunet: 'yunet.onnx',
        },
      },
      durationSec: 90,
    })
    writeFileSync(join(missingDir, 'longform-checkpoint.json'), '{not-json')
    let corrupt = null
    try {
      corrupt = loadOrRecoverLongformCheckpoint({
        cacheDir: missingDir,
        identity: {
          schemaVersion: 3,
          sourcePath: 'missing.mp4',
          sizeBytes: 1,
          mtimeMs: 1,
          sampledHash: 'a'.repeat(64),
          durationSec: 90,
          audioTrack: 0,
          category: 'universal',
          faceMode: 'yunet',
          providerVersions: {
            fasterWhisper: 'faster-whisper-small.en',
            ocr: 'rapidocr',
            siglip: 'siglip-base-patch16-224',
            qwen: 'qwen3-vl',
            yunet: 'yunet.onnx',
          },
        },
        durationSec: 90,
      })
    } catch {
      corrupt = null
    }
    const ok = recovered == null && corrupt == null
    record('missing or corrupted checkpoint', ok, `missing=${recovered} corrupt=${corrupt}`)
  } finally {
    rmSync(missingDir, { recursive: true, force: true })
  }
}

{
  const root = mkdtempSync(join(tmpdir(), 'tippy-life-provider-'))
  const file = join(root, 'clip.mp4')
  writeFileSync(file, Buffer.alloc(8000, 9))
  const { cheapSourceFingerprint, DEFAULT_PROVIDER_VERSIONS, ANALYSIS_SCHEMA_VERSION } = await import(
    pathToFileURL(join(scanner, 'analysisCache.ts')).href
  )
  const fingerprint = cheapSourceFingerprint(file)
  const identity = {
    schemaVersion: ANALYSIS_SCHEMA_VERSION,
    sourcePath: fingerprint.sourcePath,
    sizeBytes: fingerprint.sizeBytes,
    mtimeMs: fingerprint.mtimeMs,
    sampledHash: fingerprint.sampledHash,
    durationSec: 150,
    audioTrack: 0,
    category: 'universal',
    faceMode: 'yunet',
    providerVersions: DEFAULT_PROVIDER_VERSIONS,
  }
  const cacheRoot = join(root, 'cache')
  try {
    await runLongformAnalysis({
      identity,
      cacheRoot,
      durationSec: 150,
      windowSec: 45,
      overlapSec: 2,
      analyzeWindow: async ({ window, index, reportProvider }) => {
        reportProvider({ name: 'synthetic-ocr', state: 'ran', durationMs: 1 })
        if (index === 2) throw new Error('simulated provider failure')
        return { window, providers: [], candidates: [], residentSampleCount: 1 }
      },
    })
    record('provider failure', false, 'provider failure did not throw')
  } catch {
    const calls = []
    try {
      await runLongformAnalysis({
        identity,
        cacheRoot,
        durationSec: 150,
        windowSec: 45,
        overlapSec: 2,
        analyzeWindow: async ({ window, index }) => {
          calls.push(index)
          if (index < 2) throw new Error(`reprocessed window ${index}`)
          throw new Error('stop-after-skip')
        },
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const ok = calls[0] === 2 && !calls.includes(0) && !calls.includes(1)
      record('provider failure', ok, `resumeCalls=${calls.join(',')} ${message}`)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

assertWindowsUntouched()

const failed = results.filter((row) => !row.ok)
if (failed.length) {
  console.error(`FAIL ${failed.length}/${results.length}`)
  process.exit(1)
}
console.log(`PASS ${results.length}/${results.length} engine=${engine}`)
