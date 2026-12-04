import { requireLocalEditGrant, SAMPLE_MANIFEST_SCHEMA } from './captureContracts'
import type { ObsReplayGrant } from './mediaHandoff'
import { decideDesktopProcessing, UNKNOWN_GPU, type GpuObservation, type ObsObservation, type ProcessingMode } from './scheduler'

const BENCHMARK_CATEGORIES = [
  'gta',
  'fps',
  'horror',
  'with_facecam',
  'without_facecam',
  'spoken_commentary',
  'loud_reaction',
  'quiet_speech',
  'background_music',
  'multiple_audio_sources',
] as const

type BenchmarkCategory = (typeof BENCHMARK_CATEGORIES)[number]

function isBenchmarkCategory(value: string): value is BenchmarkCategory {
  return (BENCHMARK_CATEGORIES as readonly string[]).includes(value)
}

const SCANNER_CLI_SUFFIX = 'services/tippy-vod-scanner/src/cli.ts'

export function resolveScannerCli(streamerstipReactRoot?: string | null): string {
  const root = streamerstipReactRoot?.trim()
  if (!root) return ''
  const normalized = root.replace(/[/\\]+$/, '')
  const sep = normalized.includes('\\') ? '\\' : '/'
  return `${normalized}${sep}${SCANNER_CLI_SUFFIX.replace(/\//g, sep)}`
}

export function resolveStreamerstipReactRootFromEnv(
  env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {},
): string {
  const fromEnv = env.TIPPY_STREAMERSTIP_REACT_ROOT?.trim()
  return fromEnv ?? ''
}

export interface SidecarPaths {
  nodePath: string
  scannerCli: string
  workDir: string
}

export interface SidecarRun {
  argv: string[]
  cwd: string
}

export type PlanResult = { ok: true; run: SidecarRun } | { ok: false; reason: string }

const CONSENT = 'creator_authorized_local_folder'

export function planAuthorize(input: {
  enabled: boolean
  paths: SidecarPaths
  ownerId: string
  rootPath: string
}): PlanResult {
  const gate = gatePaths(input.enabled, input.paths)
  if (!gate.ok) return gate
  if (!isLocalPath(input.rootPath)) return { ok: false, reason: 'remote_refused' }
  const grantPath = joinPath(input.paths.workDir, 'vod-grant.json')
  if (isInside(grantPath, input.rootPath)) return { ok: false, reason: 'output_inside_source' }
  return {
    ok: true,
    run: command(input.paths, [
      'authorize',
      '--root', input.rootPath,
      '--owner', input.ownerId,
      '--consent', CONSENT,
      '--out', grantPath,
    ]),
  }
}

export function planDesktopJob(input: {
  enabled: boolean
  paths: SidecarPaths
  filePath: string
  ownerId: string
  authorized: boolean
  audioTrack: number
  mode: ProcessingMode
  activity: ObsObservation
  resources?: { suspendProcessing: boolean }
  /** Phase 3 creator category adaptation for tippy-vod local intelligence. */
  contentProfile?: string
  /** Phase 4: mocked Claude editorial only. Never sends evidence or API keys. */
  claudeMock?: boolean
  evidenceShareConsent?: boolean
}): PlanResult {
  const gate = gatePaths(input.enabled, input.paths)
  if (!gate.ok) return gate
  if (!input.authorized) return { ok: false, reason: 'not_authorized' }
  if (!isLocalPath(input.filePath) || !/\.(mp4|mkv|mov|webm)$/i.test(input.filePath)) return { ok: false, reason: 'remote_refused' }
  if (!Number.isSafeInteger(input.audioTrack) || input.audioTrack < 0 || !input.ownerId.trim()) return { ok: false, reason: 'invalid_job_options' }
  if (isInside(input.paths.workDir, parentOf(input.filePath))) return { ok: false, reason: 'output_inside_source' }
  const decision = decideDesktopProcessing({ requestedMode: input.mode, obs: input.activity, gpu: UNKNOWN_GPU })
  const lightweight = input.mode === 'live'
  // Live mode runs economical nomination only (no full ASR/Director). Full jobs still need transcription headroom.
  if (input.resources?.suspendProcessing || input.activity.recording || input.activity.streaming) {
    return { ok: false, reason: 'resources_suspended' }
  }
  if (!lightweight && !decision.allowTranscription) {
    return { ok: false, reason: 'resources_suspended' }
  }
  if (input.claudeMock && !input.evidenceShareConsent) {
    return { ok: false, reason: 'evidence_consent_required' }
  }
  const args = [
    'job', '--file', input.filePath, '--out', input.paths.workDir, '--owner', input.ownerId,
    '--desktop-local', 'true', '--consent', 'creator_authorized_local_file',
    '--audio-track', String(input.audioTrack),
  ]
  if (lightweight) args.push('--lightweight', 'true')
  else if (input.contentProfile?.trim()) args.push('--content-profile', input.contentProfile.trim())
  if (input.claudeMock) args.push('--claude-mock', 'true')
  return { ok: true, run: command(input.paths, args) }
}

export function planScan(input: {
  enabled: boolean
  paths: SidecarPaths
  grantPath: string
  filePath: string
  authorized: boolean
  mode: ProcessingMode
  activity: ObsObservation
  gpu?: GpuObservation
  resources?: { suspendProcessing: boolean }
}): PlanResult {
  const gate = gatePaths(input.enabled, input.paths)
  if (!gate.ok) return gate
  if (input.resources?.suspendProcessing) return { ok: false, reason: 'resources_suspended' }
  if (!input.authorized) return { ok: false, reason: 'not_authorized' }
  if (!isLocalPath(input.filePath) || !isLocalPath(input.grantPath)) return { ok: false, reason: 'remote_refused' }
  const decision = decideDesktopProcessing({
    requestedMode: input.mode,
    obs: input.activity,
    gpu: input.gpu ?? UNKNOWN_GPU,
  })
  const out = joinPath(input.paths.workDir, 'extracted')
  if (isInside(out, parentOf(input.filePath))) return { ok: false, reason: 'output_inside_source' }
  return {
    ok: true,
    run: command(input.paths, [
      'scan',
      '--grant', input.grantPath,
      '--out', out,
      '--file', input.filePath,
      '--asr', decision.allowTranscription ? 'local' : 'off',
      '--footage', 'authorized_local',
    ]),
  }
}

export function planEdit(input: {
  enabled: boolean
  paths: SidecarPaths
  manifestPath: string
  ownerId: string
  sampleId: string
  selected: boolean
  mode: ProcessingMode
  activity: ObsObservation
  gpu?: GpuObservation
  resources?: { suspendProcessing: boolean }
  source?: string
  grants?: readonly unknown[]
}): PlanResult {
  const gate = gatePaths(input.enabled, input.paths)
  if (!gate.ok) return gate
  if (input.resources?.suspendProcessing) return { ok: false, reason: 'resources_suspended' }
  if (!input.selected) return { ok: false, reason: 'not_selected' }
  if (!isLocalPath(input.manifestPath)) return { ok: false, reason: 'remote_refused' }
  const allowed = requireLocalEditGrant({
    ownerId: input.ownerId,
    source: input.source ?? '',
    grants: input.grants ?? [],
  })
  if (!allowed.ok) return { ok: false, reason: allowed.reason }
  const decision = decideDesktopProcessing({
    requestedMode: input.mode,
    obs: input.activity,
    gpu: input.gpu ?? UNKNOWN_GPU,
  })
  if (!decision.allowRender || decision.maxGpuEncoderSessions === 0) return { ok: false, reason: 'mode_blocks_edit' }
  const out = joinPath(input.paths.workDir, 'rendered')
  return {
    ok: true,
    run: command(input.paths, [
      'edit',
      '--manifest', input.manifestPath,
      '--out', out,
      '--owner', input.ownerId,
      '--sample', input.sampleId,
    ]),
  }
}

/** Mirrors tippy-media SampleManifestEntry route fields on the shared tippy.sample-manifest.v1 contract. */
export type ReplayIntelligenceRoute =
  | 'fast-path'
  | 'local-deep'
  | 'claude-assisted'
  | 'request-context'
  | 'creator-review'
  | 'reuse-cache'
  | 'reuse-render'
  | 'local-fallback'

export interface ReplayManifestSample {
  id: string
  source: string
  startSec: 0
  endSec: number
  durationSec: number
  detectionReason: string
  classification: BenchmarkCategory[]
  audioTracks: []
  intelligenceRoute?: ReplayIntelligenceRoute
  routeReason?: string
}

export interface ReplayManifest {
  schema: typeof SAMPLE_MANIFEST_SCHEMA
  footage: 'real'
  authorization: {
    ownerId: string
    consent: 'creator_authorized_local_replay'
    savedAt: string
  }
  samples: ReplayManifestSample[]
}

export function planReplayManifest(input: {
  grant: ObsReplayGrant | null
  editGrants?: readonly unknown[]
  category: string
  durationSec: number
}): { ok: true; manifest: ReplayManifest } | { ok: false; reason: string } {
  if (!input.grant) return { ok: false, reason: 'not_authorized' }
  if (!isLocalPath(input.grant.replayPath)) return { ok: false, reason: 'remote_refused' }
  const allowed = requireLocalEditGrant({
    ownerId: input.grant.ownerId,
    source: input.grant.replayPath,
    grants: input.editGrants ?? [],
  })
  if (!allowed.ok) return { ok: false, reason: allowed.reason }
  if (!isBenchmarkCategory(input.category)) return { ok: false, reason: 'category_required' }
  if (!Number.isFinite(input.durationSec) || input.durationSec <= 0 || input.durationSec > 120) {
    return { ok: false, reason: 'window_exceeds_120s' }
  }
  return {
    ok: true,
    manifest: {
      schema: SAMPLE_MANIFEST_SCHEMA,
      footage: 'real',
      authorization: {
        ownerId: input.grant.ownerId,
        consent: 'creator_authorized_local_replay',
        savedAt: input.grant.savedAt,
      },
      samples: [{
        id: 'obs-replay',
        source: input.grant.replayPath,
        startSec: 0,
        endSec: input.durationSec,
        durationSec: input.durationSec,
        detectionReason: 'Creator-owned OBS replay. Tippy did not invent a highlight category.',
        intelligenceRoute: 'fast-path',
        routeReason: 'Live/OBS capture: lightweight assessment and targeted creator review.',
        classification: [input.category],
        audioTracks: [],
      }],
    },
  }
}

function gatePaths(enabled: boolean, paths: SidecarPaths): { ok: true } | { ok: false; reason: string } {
  if (!enabled) return { ok: false, reason: 'flag_off' }
  if (!isNodeProgram(paths.nodePath)) return { ok: false, reason: 'bad_node' }
  if (!isScannerCli(paths.scannerCli)) return { ok: false, reason: 'bad_cli' }
  if (!isLocalPath(paths.workDir)) return { ok: false, reason: 'bad_workdir' }
  return { ok: true }
}

function command(paths: SidecarPaths, args: string[]): SidecarRun {
  return {
    cwd: paths.workDir,
    argv: [paths.nodePath, '--experimental-strip-types', paths.scannerCli, ...args],
  }
}

function isNodeProgram(value: string): boolean {
  if (value === 'node') return true
  return isLocalPath(value) && /[/\\]node(\.exe)?$/i.test(value)
}

function isScannerCli(value: string): boolean {
  return isLocalPath(value) && value.replace(/\\/g, '/').endsWith('services/tippy-vod-scanner/src/cli.ts')
}

function isLocalPath(value: string): boolean {
  const path = value.trim()
  if (!path || path.includes('://') || path.toLowerCase().includes('twitch.tv')) return false
  if (path.startsWith('/') || path.startsWith('\\\\')) return true
  return /^[A-Za-z]:[\\/]/.test(path)
}

function isInside(child: string, parent: string): boolean {
  const left = child.replace(/\\/g, '/').replace(/\/+$/, '')
  const right = parent.replace(/\\/g, '/').replace(/\/+$/, '')
  return left === right || left.startsWith(`${right}/`)
}

function parentOf(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/')
  const index = normalized.lastIndexOf('/')
  return index <= 0 ? normalized : normalized.slice(0, index)
}

function joinPath(dir: string, name: string): string {
  if (dir.includes('\\')) return `${dir.replace(/\\+$/, '')}\\${name}`
  return `${dir.replace(/\/+$/, '')}/${name}`
}
