export type WebcamShape = "circular" | "rectangular" | "none";
export type WebcamCorner =
  | "top-right"
  | "top-left"
  | "bottom-right"
  | "bottom-left"
  | "unknown";
export type WebcamConfidence = "high" | "medium" | "low" | "none";
export type WebcamSource = "stored" | "detected" | "manual";

export interface WebcamGeometry {
  crop: string;
  shape: WebcamShape;
  corner: WebcamCorner;
  confidence: WebcamConfidence;
  source: WebcamSource;
  updatedAt?: string;
}

export interface ProbeInfo {
  durationMs: number;
  width: number;
  height: number;
  frameRate: number;
  videoCodec: string;
  audioCodec: string;
  sizeBytes: number;
}

export interface MediaAsset {
  mediaId: string;
  originalPath: string;
  fileName: string;
  proxyPath: string | null;
  audioPath: string | null;
  thumbnailPath: string | null;
  /** Active bounded preview window path (not full-length). */
  previewPath?: string | null;
  /** Source timeline offset (ms) covered by previewPath. */
  previewWindowStartMs?: number;
  /** On-disk LRU of prepared windows (cap 3; mirrors Rust MediaAsset.previewWindows). */
  previewWindows?: Array<{
    windowStartMs: number;
    path: string;
    lastUsedAtMs?: number;
  }>;
  waveform: number[];
  probe: ProbeInfo | null;
  importedAt: string;
  sourceBytes?: number;
  scenes: SceneSpan[];
  silences: SilenceSpan[];
  /** Stored/detected webcam crop for this recording. Never a generic top-right guess. */
  webcamGeometry?: WebcamGeometry | null;
}

export interface SceneSpan {
  startMs: number;
  endMs: number;
  thumbnailPath: string | null;
}

export interface SilenceSpan {
  startMs: number;
  endMs: number;
}

export interface TranscriptWord {
  startMs: number;
  endMs: number;
  text: string;
}

export interface TranscriptSegment {
  segmentId: string;
  startMs: number;
  endMs: number;
  text: string;
  speaker: string | null;
  profanity: boolean;
  words?: TranscriptWord[];
}

export interface Transcript {
  mediaId: string;
  segments: TranscriptSegment[];
}

export interface MomentScores {
  hookStrength: number;
  emotion: number;
  clarity: number;
  payoff: number;
  pacing: number;
  standaloneContext: number;
}

export interface MomentIdentityEvidence {
  frameHashes?: string[] | null;
  audioSignature?: string | null;
  visualEmbedding?: number[] | null;
}

export interface Moment {
  momentId: string;
  mediaId: string;
  startMs: number;
  endMs: number;
  usableMs: number;
  category: string;
  quote: string;
  explanation: string;
  previewPath: string | null;
  scores: MomentScores;
  /** Optional stored hashes/signatures. Never required to open a saved analysis. */
  identityEvidence?: MomentIdentityEvidence | null;
}

/** Engine-written canonical groups. Gallery display only; never rewritten here. */
export interface CanonicalHighlightGroup {
  representativeId: string;
  memberIds: string[];
  reasons?: string[] | null;
  evidence?: Record<string, unknown> | null;
}

export interface CanonicalHighlights {
  schemaVersion: number;
  groups: CanonicalHighlightGroup[];
}

export interface SequenceClip {
  mediaId: string;
  startMs: number;
  endMs: number;
}

export interface EditorClip {
  clipId: string;
  track: string;
  mediaId: string;
  sourceInMs: number;
  sourceOutMs: number;
  timelineInMs: number;
  volume: number;
}

export interface EditorState {
  clips: EditorClip[];
  crop: string;
  punchIn: boolean;
  punchInMs: number;
  transition: string;
  overlayText: string;
  overlayStartMs: number;
  overlayEndMs: number;
  history: unknown[];
  redo?: unknown[];
}

export interface IndependentSource {
  path: string;
  offsetMs: number;
  hidden?: boolean;
  crop?: string;
  gain?: number;
  muted?: boolean;
  fadeInMs?: number;
  fadeOutMs?: number;
}

export interface AssemblyLayout {
  cameraSource?: IndependentSource;
  audioSource?: IndependentSource;
  layout: "full" | "gaming" | "gameplay-heavy" | "balanced" | "floating" | "gameplay" | "blurred";
  facecam: string;
  gameplay: string;
  cameraSize: number;
  cameraX: number;
  cameraY: number;
  placementMode: "automatic" | "manual";
  webcamPlacement: "automatic" | "top" | "bottom";
  cameraShape: "rectangular" | "circular";
  captionFont: string;
  captionColor: string;
  captionPosition: "top" | "bottom";
  captionOutline: number;
  captionShadow: number;
  audioGain: number;
  audioMuted: boolean;
  fadeInMs: number;
  fadeOutMs: number;
  audioTrack: number;
}

export interface TimelineEdit {
  op: string;
  clipId?: string;
  captionId?: string;
  text?: string;
  startMs?: number;
  endMs?: number;
  atMs?: number;
  volume?: number;
  enabled?: boolean;
  kind?: string;
}

export interface CaptionCue {
  captionId: string;
  startMs: number;
  endMs: number;
  text: string;
}

export interface ReviewChange {
  changeId: string;
  kind: string;
  label: string;
  undone: boolean;
  accepted: boolean;
}

export interface Sequence {
  sequenceId: string;
  name: string;
  clips: SequenceClip[];
  momentId: string;
  variation: string;
  aspectRatio: string;
  captionTheme: string;
  exportPreset: string;
  captions: CaptionCue[];
  changes: ReviewChange[];
  previewPath: string | null;
  sourceStartMs: number;
  sourceEndMs: number;
  editor: EditorState;
  assemblyLayout?: AssemblyLayout | null;
}

export interface ActionRecord {
  actionId: string;
  action: string;
  projectId: string;
  createdAt: string;
  payload: unknown;
  requiresApproval: boolean;
}

export interface ExportRecord {
  exportId: string;
  mediaId: string;
  path: string;
  createdAt: string;
  sequenceId: string;
}

export interface VersionEntry {
  versionId: string;
  label: string;
  createdAt: string;
}

export interface TippyContext {
  privacyMode: "local_first" | "cloud_assisted" | "cloud_project";
  versions: VersionEntry[];
}

export type JobState =
  | "queued"
  | "planning"
  | "ready"
  | "running"
  | "waiting_for_dependency"
  | "waiting_for_tool"
  | "waiting_for_user"
  | "paused"
  | "retrying"
  | "failed"
  | "completed"
  | "cancelled";

export interface Job {
  jobId: string;
  projectId: string;
  type: string;
  agent: string;
  state: JobState;
  progress: number;
  dependencies: string[];
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  error: string | null;
  mediaId: string;
  message: string;
  subjectId: string;
  explanation: string;
}

export interface Project {
  originEncounterId?: string | null;
  schemaVersion: number;
  projectId: string;
  name: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
  media: MediaAsset[];
  sequences: Sequence[];
  transcript: Transcript;
  moments: Moment[];
  jobs: Job[];
  actions: ActionRecord[];
  exports: ExportRecord[];
  brandProfile: Record<string, unknown>;
  tippyContext: TippyContext;
  /** Present only after analysis finalization persists duplicate groups. */
  canonicalHighlights?: CanonicalHighlights | null;
}

export interface ProjectCard {
  projectId: string;
  name: string;
  updatedAt: string;
  mediaCount: number;
  error: string | null;
}

export interface JobListItem {
  jobId: string;
  projectId: string;
  projectName: string;
  jobType: string;
  state: JobState;
  progress: number;
  error: string | null;
  message: string;
}

export interface Workspace {
  projects: ProjectCard[];
  jobs: JobListItem[];
}

export interface EngineStatus {
  ready: boolean;
  ffmpeg: boolean;
  ffprobe: boolean;
  message: string;
}

export interface LocalAccount {
  ownerId: string;
  status: string;
  label: string;
}

export interface FeatureFlags {
  desktopMultiAgent: boolean;
  desktopCloudRender: boolean;
  desktopAutoReframe: boolean;
  desktopCreatorMemory: boolean;
  desktopMobileApproval: boolean;
  desktopOperatorMode: boolean;
  desktopChatReplay: boolean;
  desktopVodIntelligence: boolean;
  streamerstipReactRoot?: string | null;
}

export interface CanonicalIntelligenceReadiness {
  flagEnabled: boolean;
  sessionAuthorized?: boolean;
  effectiveEnabled?: boolean;
  selectedEngine?: 'canonical' | 'scout' | 'blocked' | string;
  canRun: boolean;
  scoutFallbackForbidden?: boolean;
  safeStartupActive?: boolean;
  speechReady?: boolean;
  ocrReady?: boolean;
  visionReady?: boolean;
  qwenReady?: boolean;
  scannerCli?: string | null;
  speechPython?: string | null;
  ocrPython?: string | null;
  visionPython?: string | null;
  directorWorker?: string | null;
  freeVramMb?: number | null;
  fasterWhisperModel?: string | null;
  fasterWhisperModelReady?: boolean;
  rapidOcrReady?: boolean;
  siglipReady?: boolean;
  qwenModelReady?: boolean;
  degraded?: string[];
  reasons: string[];
  blockedReason?: string | null;
}

export interface EngineIdentity {
  expectedSha: string;
  actualSha: string | null;
  loadedRoot: string | null;
  canonicalRoot: string | null;
  source: string;
  matches: boolean;
  refuseMessage: string;
}

export interface AppMeta {
  schemaVersion: number;
  engine: EngineStatus;
  account: LocalAccount;
  flags: FeatureFlags;
  dataDir: string;
  previewOrigin: string;
  streamerstipReactRoot?: string | null;
  vodScannerCli?: string | null;
  engineIdentity?: EngineIdentity;
  canonicalIntelligence?: CanonicalIntelligenceReadiness;
  guardSimulateEnabled?: boolean;
  t1Automation?: boolean;
  hostPlatform?: string;
}

export interface TippyEvent {
  kind: string;
  projectId: string;
  jobId: string | null;
  state: string | null;
  progress: number | null;
  message: string;
}

export interface TippyHit {
  segmentId: string;
  startMs: number;
  endMs: number;
  text: string;
}

export interface TippyReply {
  connected: boolean;
  handled: boolean;
  message: string;
  hits: TippyHit[];
}

export type LibraryItemKind = "original" | "export" | "generated" | string;
export type LibraryAspect = "horizontal" | "vertical" | "square" | "unknown";

export interface LibraryFolder {
  id: string;
  parentId: string | null;
  name: string;
  createdAt: string;
}

export interface EncounterBounds { startSec: number; endSec: number }

export interface LibraryItem {
  id: string;
  kind: LibraryItemKind;
  title: string;
  sourcePath: string;
  projectId: string | null;
  mediaId: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  /** Source file size when known (metadata only). */
  sizeBytes?: number | null;
  favorite: boolean;
  trashedAt: string | null;
  createdAt: string;
  missing: boolean;
  aspect?: LibraryAspect;
  thumbnailPath?: string | null;
  encounterId?: string | null;
  encounterBounds?: EncounterBounds | null;
  encounterFeedback?: string | null;
  encounterDecision?: {
    decision: "approved" | "rejected";
    version: string | null;
    bounds: EncounterBounds;
    decidedAt: string;
  } | null;
  webcamGeometry?: WebcamGeometry | null;
  encounter?: {
    id: string;
    startSec: number;
    endSec: number;
    outcome: "recommended" | "needs-review" | "false-positive";
    reason: string;
    title?: string | null;
    description?: string | null;
    whyWorthClipping?: string | null;
    confidence?: number | null;
    path?: string | null;
    editorialPolicyVersion?: number | null;
    historicalReason?: string | null;
    evidenceTimeline?: Array<{ atSec: number; kind: string; text: string }>;
    editorial?: {
      tier?: string;
      factual?: string;
      dimensions?: { payoff?: string };
      explanation?: string;
      versions?: Array<{ id: string; label: string; startSec: number; endSec: number }>;
    } | null;
  } | null;
}

export interface LibraryMembership {
  folderId: string;
  itemId: string;
}

export interface LibraryCatalog {
  folders: LibraryFolder[];
  items: LibraryItem[];
  memberships: LibraryMembership[];
}
