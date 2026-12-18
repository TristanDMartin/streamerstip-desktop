import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { resolveEngineRoot } from './guard-session-engine-root.mjs'

const engine = resolveEngineRoot()
const probe = join(import.meta.dirname, 'guard-session-admission-probe.mjs')

if (!engine) {
  test('engine Guard checkout is required for admission contract tests', { skip: true }, () => {})
} else {
  const scanner = join(engine, 'services', 'tippy-vod-scanner', 'src')
  const { isStaleCrashMarker, readIntensiveMarker } = await import(
    pathToFileURL(join(scanner, 'intensiveGuard.ts')).href
  )
  const { crashRecoveryFromOutDir } = await import(
    pathToFileURL(join(scanner, 'tippyGuardBridge.ts')).href
  )
  const { admitLongformAnalysis } = await import(
    pathToFileURL(join(scanner, 'longformAnalysis.ts')).href
  )
  const { guardTelemetryForLongform, markLongformJobUserCancelled } = await import(
    pathToFileURL(join(scanner, 'desktopLongformFindAi.ts')).href
  )

  function writeCrash(dir, extra = {}) {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'intensive-work.marker.json'), JSON.stringify({
      schema: 'tippy.intensive-marker.v1',
      pid: 2147000111,
      startedAt: '2026-12-18T02:25:38.840Z',
      kind: 'analysis',
      cleanExit: false,
      ...extra,
    }))
  }

  function runProbe(dir, manual) {
    return spawnSync(process.execPath, ['--experimental-strip-types', probe, dir], {
      encoding: 'utf8',
      env: {
        ...process.env,
        TIPPY_STREAMERSTIP_REACT_ROOT: engine,
        TIPPY_MANUAL_INTENSIVE_RESUME: manual ? '1' : '',
      },
    })
  }

  test('user-cancelled markers admit without manual resume', () => {
    const root = mkdtempSync(join(tmpdir(), 'tippy-guard-cancel-'))
    const job = join(root, 'jobs', 'cancelhash')
    try {
      writeCrash(root)
      writeCrash(job)
      writeFileSync(join(job, 'source-identity.json'), JSON.stringify({ id: 'cancelhash' }))
      markLongformJobUserCancelled(root)
      assert.equal(isStaleCrashMarker(readIntensiveMarker(job)), false)
      assert.equal(crashRecoveryFromOutDir(root), false)
      const telemetry = guardTelemetryForLongform(root)
      assert.equal(telemetry.crashMarkerPresent, false)
      const decision = admitLongformAnalysis(telemetry)
      assert.equal(decision.emergencyStop, false)
      assert.notEqual(decision.level, 'crash_recovery')
      const admitted = runProbe(root, false)
      assert.equal(admitted.status, 0, admitted.stderr)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('genuine crash refuses auto-resume and admits only with explicit manual resume', () => {
    const root = mkdtempSync(join(tmpdir(), 'tippy-guard-crash-'))
    try {
      writeCrash(root)
      assert.equal(crashRecoveryFromOutDir(root), true)
      const blocked = admitLongformAnalysis({
        ...guardTelemetryForLongform(root),
        crashMarkerPresent: true,
        manualResumeAuthorized: false,
      })
      assert.equal(blocked.level, 'crash_recovery')
      assert.equal(blocked.emergencyStop, true)
      assert.notEqual(runProbe(root, false).status, 0)
      const allowed = admitLongformAnalysis({
        ...guardTelemetryForLongform(root),
        crashMarkerPresent: true,
        manualResumeAuthorized: true,
      })
      assert.notEqual(allowed.level, 'crash_recovery')
      const admitted = runProbe(root, true)
      assert.equal(admitted.status, 0, admitted.stderr)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('parent user-cancel with nested crash still refuses until nested cancel or manual resume', () => {
    const root = mkdtempSync(join(tmpdir(), 'tippy-guard-nested-'))
    const job = join(root, 'jobs', 'nestedhash')
    try {
      writeCrash(root, { pid: 0, exitReason: 'user-cancelled' })
      writeCrash(job)
      writeFileSync(join(job, 'source-identity.json'), JSON.stringify({ id: 'nestedhash' }))
      assert.equal(crashRecoveryFromOutDir(root), true)
      assert.notEqual(runProbe(root, false).status, 0)
      assert.equal(runProbe(root, true).status, 0)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
}
