#!/usr/bin/env node
/**
 * Admission-only probe. Loads the pinned engine Guard implementations.
 * Usage: node --experimental-strip-types guard-session-admission-probe.mjs <outDir>
 */
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'

const outDir = process.argv[2]
if (!outDir) {
  console.error('usage: guard-session-admission-probe.mjs <outDir>')
  process.exit(2)
}

const root = process.env.TIPPY_STREAMERSTIP_REACT_ROOT
  || 'E:\\streamerstipReact-longform-resume-pin-fc63404b'
const scanner = join(root, 'services', 'tippy-vod-scanner', 'src')
const { beginCanonicalProductionGuard, endCanonicalProductionGuard, isStaleCrashMarker, readIntensiveMarker } =
  await import(pathToFileURL(join(scanner, 'intensiveGuard.ts')).href)
const { crashRecoveryFromOutDir, decideFromSimulatedTelemetry } =
  await import(pathToFileURL(join(scanner, 'tippyGuardBridge.ts')).href)
const { admitLongformAnalysis, assertLongformAdmission } =
  await import(pathToFileURL(join(scanner, 'longformAnalysis.ts')).href)
const { guardTelemetryForLongform } =
  await import(pathToFileURL(join(scanner, 'desktopLongformFindAi.ts')).href)

const manual = process.env.TIPPY_MANUAL_INTENSIVE_RESUME === '1'
const telemetry = {
  ...guardTelemetryForLongform(outDir),
  crashMarkerPresent: crashRecoveryFromOutDir(outDir),
  manualResumeAuthorized: manual,
}
const decision = admitLongformAnalysis(telemetry)
try {
  assertLongformAdmission(decision)
  beginCanonicalProductionGuard({
    outDir,
    rssMb: 180,
    gpu: {
      cudaAvailable: false,
      nvencAvailable: false,
      vramTotalMb: null,
      vramUsedMb: null,
      encoderSessions: null,
    },
    manualResumeAuthorized: manual,
  })
  endCanonicalProductionGuard(outDir)
  process.stdout.write(JSON.stringify({
    admitted: true,
    crashMarkerPresent: telemetry.crashMarkerPresent,
    stale: isStaleCrashMarker(readIntensiveMarker(outDir)),
    level: decision.level,
    bridge: decideFromSimulatedTelemetry(telemetry).level,
  }) + '\n')
  process.exit(0)
} catch (error) {
  const message = error instanceof Error ? error.message : String(error)
  process.stderr.write(`${message}\n`)
  process.exit(1)
}
