import type {
  AssemblyLayout,
  LibraryItem,
  MediaAsset,
  Moment,
  Project,
  TranscriptSegment,
} from "../types";
import {
  captionFrameAt,
  clipRelativeWordsFromTranscript,
  type CaptionFrame,
} from "./captionPreview";
import {
  canDirectH264LoopbackPlayback,
  isHeavyProjectMedia,
} from "./clipPlayback";
import { defaultAssemblyLayout } from "./exportCompositionSpec";
import {
  canonicalScannerLayout,
  resolvePortraitLayout,
} from "./generateComposition";
import {
  PREVIEW_WINDOW_CACHE_CAP,
  createPreviewWindowCache,
  lookupPreviewWindowCache,
  touchPreviewWindowCache,
  type PreviewWindowCache,
} from "./previewWindowCache";
import { creatorClipTitle } from "./highlightClassification";
import {
  consolidateProjectMoments,
  transcriptForWindow,
  type RangeEvidenceMap,
} from "./highlightIdentity";
import { pathWithinDataDir, videoPlaybackSrc } from "./mediaPlaybackUrl";
import { applySafeStudioLayout } from "./studioLayout";
import { reliableWebcamCrop, validStoredCrop } from "./webcamGeometry";
import {
  PREVIEW_WINDOW_MS,
  previewWindowCoversRange,
} from "./previewWindow";

export const GALLERY_STORAGE_PREFIX = "tippy-results-gallery:";
export const GALLERY_PAGE_SIZE = 24;
export const GALLERY_ACTIVE_PLAYER_CAP = 1;
export const GALLERY_PREVIEW_CACHE_CAP = PREVIEW_WINDOW_CACHE_CAP;
export const GALLERY_SWIPE_THRESHOLD_PX = 72;
export const GALLERY_TRIM_MIN_SPAN_MS = 400;
export const GALLERY_TRIM_STEP_MS = 100;

export type GalleryQueue = "recommended" | "needs-review" | "passed";
export type GalleryMode = "grid" | "swipe";
export type GalleryDecision = "approved" | "passed";
export type GalleryAspect = "vertical" | "horizontal";

export type GalleryCaptionStyle = "dynamic" | "classic";
export type GalleryGameplayFraming = "left" | "center" | "right";

export interface GalleryCardEdit {
  startMs: number;
  endMs: number;
  captionsEnabled: boolean;
  captionStyle?: GalleryCaptionStyle;
  layout: AssemblyLayout["layout"];
  layoutChoice?: "creator";
  facecam: string;
  facecamSource?: "manual" | "stored";
  cameraSize?: number;
  cameraX?: number;
  cameraY?: number;
  placementMode?: AssemblyLayout["placementMode"];
  gameplayFraming?: GalleryGameplayFraming;
}

export interface GalleryDecisionRecord {
  momentId: string;
  previous: GalleryDecision | null;
}

export interface GalleryPersistedState {
  decisions: Record<string, GalleryDecision>;
  undoStack: GalleryDecisionRecord[];
  edits: Record<string, GalleryCardEdit>;
  mode: GalleryMode;
  queue: GalleryQueue;
}

export interface GalleryCard {
  momentId: string;
  mediaId: string;
  title: string;
  startMs: number;
  endMs: number;
  durationMs: number;
  queue: "recommended" | "needs-review";
  thumbnailPath: string | null;
  libraryItemId: string | null;
  decision: GalleryDecision | null;
  edit: GalleryCardEdit;
}

export interface GalleryPlayback {
  sourcePath: string;
  src: string;
  range: { startSec: number; endSec: number };
  needsPreviewWindow: boolean;
  usesBoundedWindow: boolean;
  windowStartMs: number;
}

const EMPTY_STATE: GalleryPersistedState = {
  decisions: {},
  undoStack: [],
  edits: {},
  mode: "grid",
  queue: "recommended",
};

export function galleryStorageKey(projectId: string): string {
  return `${GALLERY_STORAGE_PREFIX}${projectId}`;
}

export function shouldAutoOpenResultsGallery(input: {
  momentsCount: number;
  analysisComplete: boolean;
}): boolean {
  return input.analysisComplete && input.momentsCount > 0;
}

export function momentGalleryQueue(
  moment: Pick<Moment, "category">,
): "recommended" | "needs-review" {
  return /needs review/i.test(moment.category) ? "needs-review" : "recommended";
}

export function libraryItemIdForMoment(momentId: string): string | null {
  if (!momentId.startsWith("enc_")) {
    return null;
  }
  const encounterId = momentId.slice(4).trim();
  return encounterId ? `encounter:${encounterId}` : null;
}

export function momentIdForLibraryItem(
  item: Pick<LibraryItem, "id" | "encounterId" | "encounter">,
): string | null {
  const encounterId =
    item.encounter?.id?.trim() ||
    item.encounterId?.trim() ||
    (item.id.startsWith("encounter:") ? item.id.slice("encounter:".length).trim() : "");
  return encounterId ? `enc_${encounterId}` : null;
}

export function libraryGalleryProjectKey(
  item: Pick<LibraryItem, "id" | "projectId">,
): string {
  return item.projectId?.trim() || `library:${item.id}`;
}

export function mediaFromLibraryItem(item: LibraryItem): MediaAsset {
  return {
    mediaId: item.mediaId ?? item.id,
    originalPath: item.sourcePath,
    fileName: item.title,
    proxyPath: null,
    audioPath: null,
    thumbnailPath: item.thumbnailPath ?? null,
    waveform: [],
    probe: null,
    importedAt: item.createdAt,
    scenes: [],
    silences: [],
    webcamGeometry: item.webcamGeometry ?? null,
  };
}

export function findGalleryEditForLibraryItem(
  item: LibraryItem,
  storage: Pick<Storage, "getItem" | "key" | "length"> = localStorage,
): GalleryCardEdit | null {
  const momentId = momentIdForLibraryItem(item);
  if (!momentId) {
    return null;
  }
  const preferred = [
    item.projectId?.trim() ?? "",
    libraryGalleryProjectKey(item),
  ].filter(Boolean);
  for (const projectId of preferred) {
    const edit = readGalleryState(projectId, storage).edits[momentId];
    if (edit) {
      return edit;
    }
  }
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (!key?.startsWith(GALLERY_STORAGE_PREFIX)) {
      continue;
    }
    const projectId = key.slice(GALLERY_STORAGE_PREFIX.length);
    const edit = readGalleryState(projectId, storage).edits[momentId];
    if (edit) {
      return edit;
    }
  }
  return null;
}

export function librarySharedComposition(input: {
  item: LibraryItem;
  layout: AssemblyLayout["layout"];
  facecam: string;
  aspect: GalleryAspect;
  storage?: Pick<Storage, "getItem" | "key" | "length">;
}): AssemblyLayout {
  const media = mediaFromLibraryItem(input.item);
  const stored = findGalleryEditForLibraryItem(input.item, input.storage);
  const defaults = defaultGalleryComposition(media);
  const edit = sanitizeGalleryCardEdit(
    {
      startMs: stored?.startMs ?? Math.round((input.item.encounter?.startSec ?? 0) * 1000),
      endMs: stored?.endMs ?? Math.round((input.item.encounter?.endSec ?? 0) * 1000),
      captionsEnabled: stored?.captionsEnabled ?? true,
      layout: input.layout,
      facecam: input.facecam || stored?.facecam || defaults.facecam,
      cameraSize: stored?.cameraSize ?? defaults.cameraSize,
      cameraX: stored?.cameraX ?? defaults.cameraX,
      cameraY: stored?.cameraY ?? defaults.cameraY,
      placementMode: stored?.placementMode ?? defaults.placementMode,
    },
    media,
  );
  return galleryAssemblyLayout(edit, media, input.aspect);
}

export function persistLibraryGalleryCamera(
  item: LibraryItem,
  camera: {
    cameraSize: number;
    cameraX: number;
    cameraY: number;
  },
  current: AssemblyLayout,
  storage: Pick<Storage, "getItem" | "setItem" | "key" | "length"> = localStorage,
): GalleryCardEdit {
  const media = mediaFromLibraryItem(item);
  const momentId = momentIdForLibraryItem(item);
  const projectKey = libraryGalleryProjectKey(item);
  const stored = findGalleryEditForLibraryItem(item, storage);
  const edit = sanitizeGalleryCardEdit(
    {
      startMs: stored?.startMs ?? Math.round((item.encounter?.startSec ?? 0) * 1000),
      endMs: stored?.endMs ?? Math.round((item.encounter?.endSec ?? 0) * 1000),
      captionsEnabled: stored?.captionsEnabled ?? true,
      layout: current.layout,
      facecam: current.facecam,
      cameraSize: camera.cameraSize,
      cameraX: camera.cameraX,
      cameraY: camera.cameraY,
      placementMode: "manual",
    },
    media,
  );
  if (!momentId) {
    return edit;
  }
  writeGalleryState(
    projectKey,
    persistGalleryEdit(readGalleryState(projectKey, storage), momentId, edit, media),
    storage,
  );
  return edit;
}

export function defaultGalleryComposition(media: MediaAsset | null): AssemblyLayout {
  const storedCrop =
    reliableWebcamCrop({
      crop: media?.webcamGeometry?.crop,
      geometry: media?.webcamGeometry,
    }) ?? "";
  const shape = media?.webcamGeometry?.shape === "rectangular"
    ? "rectangular"
    : "circular";
  return defaultAssemblyLayout({
    layout: "floating",
    facecam: storedCrop,
    gameplay: "",
    cameraShape: shape,
  });
}

export function galleryCaptureSourceAllowed(
  dataDir: string,
  sourcePath: string,
): boolean {
  return Boolean(sourcePath.trim()) && pathWithinDataDir(dataDir, sourcePath);
}

export function galleryEditGeometry(
  edit: GalleryCardEdit,
  media: MediaAsset | null,
): MediaAsset["webcamGeometry"] {
  if (edit.facecamSource === "manual" && validStoredCrop(edit.facecam)) {
    return {
      crop: validStoredCrop(edit.facecam) ?? edit.facecam,
      shape: "circular",
      corner: "unknown",
      confidence: "high",
      source: "manual",
    };
  }
  return media?.webcamGeometry ?? null;
}

export function galleryNeedsWebcamSelection(
  edit: GalleryCardEdit,
  media: MediaAsset | null,
): boolean {
  const requested = canonicalScannerLayout(edit.layout);
  if (requested !== "floating" && requested !== "balanced") {
    return false;
  }
  return !reliableWebcamCrop({
    crop: edit.facecam,
    geometry: galleryEditGeometry(edit, media),
  });
}

export function gameplayCropForFraming(
  framing: GalleryGameplayFraming | undefined,
): string {
  if (framing === "left") {
    return "0,0,72,100";
  }
  if (framing === "right") {
    return "28,0,72,100";
  }
  return "";
}

export function sanitizeGalleryCardEdit(
  edit: GalleryCardEdit,
  media: MediaAsset | null,
): GalleryCardEdit {
  const geometry = galleryEditGeometry(edit, media);
  const facecam =
    reliableWebcamCrop({
      crop: edit.facecam,
      geometry,
    }) ?? "";
  const requested = canonicalScannerLayout(edit.layout);
  const creatorChoseGameplay =
    requested === "gameplay" && edit.layoutChoice === "creator";
  const layout = creatorChoseGameplay
    ? "gameplay"
    : requested === "balanced"
      ? "balanced"
      : requested === "floating" || requested === "gameplay"
        ? "floating"
        : resolvePortraitLayout({
            requested: edit.layout,
            facecam: edit.facecam,
            geometry,
          });
  const defaults = defaultGalleryComposition(media);
  return {
    ...edit,
    layout,
    facecam,
    facecamSource: edit.facecamSource === "manual" ? "manual" : "stored",
    captionsEnabled: edit.captionsEnabled,
    captionStyle: edit.captionStyle === "classic" ? "classic" : "dynamic",
    cameraSize: finiteCamera(edit.cameraSize, defaults.cameraSize, 15, 55),
    cameraX: finiteCamera(edit.cameraX, defaults.cameraX, 0, 100),
    cameraY: finiteCamera(edit.cameraY, defaults.cameraY, 0, 100),
    placementMode: edit.placementMode === "manual" ? "manual" : "automatic",
    gameplayFraming:
      edit.gameplayFraming === "left" || edit.gameplayFraming === "right"
        ? edit.gameplayFraming
        : "center",
  };
}

function finiteCamera(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function galleryTrimWindow(input: {
  startMs: number;
  endMs: number;
  durationMs: number;
}): { minMs: number; maxMs: number } {
  const durationMs = Math.max(0, input.durationMs);
  const startMs = Math.max(0, input.startMs);
  const endMs = Math.max(startMs + GALLERY_TRIM_MIN_SPAN_MS, input.endMs);
  const padMs = Math.max(GALLERY_TRIM_MIN_SPAN_MS, endMs - startMs);
  return {
    minMs: Math.max(0, startMs - padMs),
    maxMs: durationMs > 0 ? Math.min(durationMs, endMs + padMs) : endMs + padMs,
  };
}

export function defaultCardEdit(
  moment: Moment,
  media: MediaAsset | null,
): GalleryCardEdit {
  const composition = defaultGalleryComposition(media);
  return {
    startMs: moment.startMs,
    endMs: moment.endMs,
    captionsEnabled: true,
    captionStyle: "dynamic",
    layout: composition.layout,
    layoutChoice: undefined,
    facecam: composition.facecam,
    facecamSource: "stored",
    cameraSize: composition.cameraSize,
    cameraX: composition.cameraX,
    cameraY: composition.cameraY,
    placementMode: composition.placementMode,
    gameplayFraming: "center",
  };
}

export function pruneGalleryDecisions(
  state: GalleryPersistedState,
  moments: Array<Pick<Moment, "momentId" | "category">>,
): GalleryPersistedState {
  const recommended = new Set(
    moments
      .filter((moment) => moment.category === "Recommended")
      .map((moment) => moment.momentId),
  );
  const known = new Set(moments.map((moment) => moment.momentId));
  const decisions: Record<string, GalleryDecision> = {};
  for (const [momentId, decision] of Object.entries(state.decisions)) {
    if (!known.has(momentId)) {
      continue;
    }
    if (decision === "approved" && !recommended.has(momentId)) {
      continue;
    }
    decisions[momentId] = decision;
  }
  return {
    ...state,
    decisions,
    undoStack: state.undoStack.filter((entry) => known.has(entry.momentId)),
  };
}

export function readGalleryState(
  projectId: string,
  storage: Pick<Storage, "getItem"> = localStorage,
): GalleryPersistedState {
  try {
    const raw = storage.getItem(galleryStorageKey(projectId));
    if (!raw) {
      return { ...EMPTY_STATE, decisions: {}, undoStack: [], edits: {} };
    }
    const parsed = JSON.parse(raw) as Partial<GalleryPersistedState>;
    return {
      decisions: parsed.decisions ?? {},
      undoStack: Array.isArray(parsed.undoStack) ? parsed.undoStack : [],
      edits: parsed.edits ?? {},
      mode: parsed.mode === "swipe" ? "swipe" : "grid",
      queue:
        parsed.queue === "needs-review" || parsed.queue === "passed"
          ? parsed.queue
          : "recommended",
    };
  } catch {
    return { ...EMPTY_STATE, decisions: {}, undoStack: [], edits: {} };
  }
}

export function writeGalleryState(
  projectId: string,
  state: GalleryPersistedState,
  storage: Pick<Storage, "setItem"> = localStorage,
): void {
  storage.setItem(galleryStorageKey(projectId), JSON.stringify(state));
}

export function applyGalleryDecision(
  state: GalleryPersistedState,
  momentId: string,
  decision: GalleryDecision,
): GalleryPersistedState {
  const previous = state.decisions[momentId] ?? null;
  return {
    ...state,
    decisions: { ...state.decisions, [momentId]: decision },
    undoStack: [...state.undoStack, { momentId, previous }],
  };
}

export function undoGalleryDecision(
  state: GalleryPersistedState,
): GalleryPersistedState {
  const last = state.undoStack.at(-1);
  if (!last) {
    return state;
  }
  const decisions = { ...state.decisions };
  if (last.previous) {
    decisions[last.momentId] = last.previous;
  } else {
    delete decisions[last.momentId];
  }
  return {
    ...state,
    decisions,
    undoStack: state.undoStack.slice(0, -1),
  };
}

export function persistGalleryEdit(
  state: GalleryPersistedState,
  momentId: string,
  edit: GalleryCardEdit,
  media: MediaAsset | null = null,
): GalleryPersistedState {
  return {
    ...state,
    edits: { ...state.edits, [momentId]: sanitizeGalleryCardEdit(edit, media) },
  };
}

function identityDecision(
  memberIds: string[],
  state: GalleryPersistedState,
): GalleryDecision | null {
  const decisions = memberIds
    .map((id) => state.decisions[id] ?? null)
    .filter((value): value is GalleryDecision => Boolean(value));
  if (decisions.includes("approved")) {
    return "approved";
  }
  if (decisions.includes("passed")) {
    return "passed";
  }
  return null;
}

function identityEditMomentId(
  memberIds: string[],
  representativeId: string,
  state: GalleryPersistedState,
): string {
  if (state.edits[representativeId]) {
    return representativeId;
  }
  return memberIds.find((id) => state.edits[id]) ?? representativeId;
}

function uniqueMomentStill(
  path: string | null | undefined,
  mediaThumbnailPath: string | null | undefined,
): string | null {
  const still = (path ?? "").trim();
  if (!still) {
    return null;
  }
  const shared = (mediaThumbnailPath ?? "").trim();
  if (
    shared &&
    still.replace(/\\/g, "/").toLowerCase() ===
      shared.replace(/\\/g, "/").toLowerCase()
  ) {
    return null;
  }
  return still;
}

export function galleryCardsFromProject(
  project: Project,
  state: GalleryPersistedState,
  rangeEvidence?: RangeEvidenceMap,
): GalleryCard[] {
  const mediaById = new Map(project.media.map((item) => [item.mediaId, item]));
  const momentsById = new Map(project.moments.map((moment) => [moment.momentId, moment]));
  const groups = consolidateProjectMoments(
    project,
    {
      decisions: state.decisions,
      edits: state.edits,
    },
    rangeEvidence,
  );
  return groups.map((group) => {
    const moment = momentsById.get(group.representative.id) ?? project.moments[0]!;
    const media = mediaById.get(moment.mediaId) ?? project.media[0] ?? null;
    const editMomentId = identityEditMomentId(
      group.memberIds,
      moment.momentId,
      state,
    );
    const editSource = momentsById.get(editMomentId) ?? moment;
    const edit = sanitizeGalleryCardEdit(
      state.edits[editMomentId] ?? defaultCardEdit(editSource, media),
      media,
    );
    return {
      momentId: moment.momentId,
      mediaId: moment.mediaId,
      title: creatorClipTitle({
        quote: moment.quote,
        title: moment.quote,
        description: moment.explanation,
        explanation: moment.explanation,
        transcript: transcriptForWindow(
          project.transcript?.segments ?? [],
          edit.startMs,
          edit.endMs,
        ),
        startMs: edit.startMs,
      }),
      startMs: edit.startMs,
      endMs: edit.endMs,
      durationMs: Math.max(0, edit.endMs - edit.startMs),
      queue: momentGalleryQueue(moment),
      thumbnailPath: uniqueMomentStill(moment.previewPath, media?.thumbnailPath),
      libraryItemId: libraryItemIdForMoment(moment.momentId),
      decision: identityDecision(group.memberIds, state),
      edit,
    };
  });
}

export function consolidateGalleryCards(
  cards: GalleryCard[],
  state: GalleryPersistedState,
): GalleryCard[] {
  void state;
  return cards;
}

export function visibleGalleryCards(
  cards: GalleryCard[],
  queue: GalleryQueue,
): GalleryCard[] {
  if (queue === "passed") {
    return cards.filter((card) => card.decision === "passed");
  }
  return cards.filter(
    (card) => card.queue === queue && card.decision !== "passed",
  );
}

export function paginateGalleryCards(
  cards: GalleryCard[],
  page: number,
  pageSize: number = GALLERY_PAGE_SIZE,
): GalleryCard[] {
  const start = Math.max(0, page) * pageSize;
  return cards.slice(start, start + pageSize);
}

export function nextUndecidedCard(
  cards: GalleryCard[],
  currentMomentId: string | null,
): GalleryCard | null {
  const pending = cards.filter((card) => card.decision == null);
  if (pending.length === 0) {
    return null;
  }
  if (!currentMomentId) {
    return pending[0] ?? null;
  }
  const index = pending.findIndex((card) => card.momentId === currentMomentId);
  return pending[index + 1] ?? pending[0] ?? null;
}

export function swipeDecisionFromDelta(
  deltaX: number,
  threshold: number = GALLERY_SWIPE_THRESHOLD_PX,
): GalleryDecision | null {
  if (deltaX >= threshold) {
    return "approved";
  }
  if (deltaX <= -threshold) {
    return "passed";
  }
  return null;
}

export function countActiveGalleryPlayers(activeMomentIds: readonly string[]): number {
  return new Set(activeMomentIds.filter(Boolean)).size;
}

export function boundGalleryPreviewCache(
  cache: PreviewWindowCache,
  windowStartMs: number,
  path: string,
  nowMs: number = Date.now(),
): PreviewWindowCache {
  return touchPreviewWindowCache(cache, windowStartMs, path, 1, nowMs);
}

export function createGalleryPreviewCache(): PreviewWindowCache {
  return createPreviewWindowCache(GALLERY_PREVIEW_CACHE_CAP);
}

export function lookupGalleryPreviewCache(
  cache: PreviewWindowCache,
  sourceMs: number,
  endMs?: number,
): string | null {
  return lookupPreviewWindowCache(cache, sourceMs, PREVIEW_WINDOW_MS, endMs)?.path ?? null;
}

export function lookupGalleryPreviewWindow(
  cache: PreviewWindowCache,
  startMs: number,
  endMs: number,
): { path: string; windowStartMs: number } | null {
  const hit = lookupPreviewWindowCache(cache, startMs, PREVIEW_WINDOW_MS, endMs);
  return hit ? { path: hit.path, windowStartMs: hit.windowStartMs } : null;
}

function coveringMediaPreviewWindow(
  media: MediaAsset,
  startMs: number,
  endMs: number,
): { path: string; windowStartMs: number } | null {
  const windows = [...(media.previewWindows ?? [])];
  if (media.previewPath && media.previewWindowStartMs != null) {
    windows.push({
      windowStartMs: media.previewWindowStartMs,
      path: media.previewPath,
    });
  }
  const hit = windows.find((entry) =>
    previewWindowCoversRange(startMs, endMs, entry.windowStartMs),
  );
  return hit ? { path: hit.path, windowStartMs: hit.windowStartMs } : null;
}

export function applyGalleryWebcamLayout(
  edit: GalleryCardEdit,
  nextLayout: AssemblyLayout["layout"],
  recordingCrop: string,
): { edit: GalleryCardEdit; note: string; canPreview: boolean } {
  const applied = applySafeStudioLayout(
    defaultAssemblyLayout({
      layout: edit.layout,
      facecam: edit.facecam,
    }),
    nextLayout,
    Boolean(validStoredCrop(edit.facecam) || validStoredCrop(recordingCrop)),
    recordingCrop,
  );
  const requested = canonicalScannerLayout(nextLayout) ?? applied.settings.layout;
  const sanitized = sanitizeGalleryCardEdit(
    {
      ...edit,
      layout: requested === "full" ? "floating" : requested,
      layoutChoice: "creator",
      facecam: applied.settings.facecam || edit.facecam || recordingCrop,
    },
    null,
  );
  return {
    edit: sanitized,
    note: applied.note,
    canPreview:
      applied.canGenerate ||
      sanitized.layout === "gameplay",
  };
}

export function galleryCaptionFrame(input: {
  segments: TranscriptSegment[];
  startMs: number;
  endMs: number;
  timeMs: number;
  captionsEnabled: boolean;
  fallbackText?: string;
}): CaptionFrame | null {
  if (!input.captionsEnabled) {
    return null;
  }
  const words = clipRelativeWordsFromTranscript({
    segments: input.segments,
    sourceInMs: input.startMs,
    sourceOutMs: input.endMs,
  });
  const timeSec = Math.max(0, (input.timeMs - input.startMs) / 1000);
  if (words.length === 0) {
    return null;
  }
  return captionFrameAt(words, timeSec);
}

export function resolveGalleryPlayback(input: {
  media: MediaAsset;
  startMs: number;
  endMs: number;
  previewOrigin: string;
  dataDir: string;
  cachedPreviewPath?: string | null;
  cachedPreviewWindowStartMs?: number | null;
}): GalleryPlayback {
  const media = input.media;
  const heavySource = isHeavyProjectMedia({
    durationMs: media.probe?.durationMs,
    sizeBytes: media.probe?.sizeBytes,
    sourceBytes: media.sourceBytes,
  });
  const prefersDirectH264 =
    !heavySource &&
    canDirectH264LoopbackPlayback({
      videoCodec: media.probe?.videoCodec,
      audioCodec: media.probe?.audioCodec,
      durationMs: media.probe?.durationMs,
      sizeBytes: media.probe?.sizeBytes ?? media.sourceBytes,
    });
  const cachedPath = input.cachedPreviewPath?.trim() || "";
  const cachedWindowStartMs =
    input.cachedPreviewWindowStartMs ??
    media.previewWindows?.find((entry) => entry.path === cachedPath)
      ?.windowStartMs ??
    (media.previewPath === cachedPath ? media.previewWindowStartMs : null);
  const cachedWindow =
    cachedPath && cachedWindowStartMs != null
      ? {
          path: cachedPath,
          windowStartMs: cachedWindowStartMs,
        }
      : null;
  const covering =
    (cachedWindow &&
    previewWindowCoversRange(
      input.startMs,
      input.endMs,
      cachedWindow.windowStartMs,
    )
      ? cachedWindow
      : null) ?? coveringMediaPreviewWindow(media, input.startMs, input.endMs);
  const previewPath = covering?.path || "";
  const windowStartMs = covering?.windowStartMs ?? 0;
  const hasProxy = Boolean(media.proxyPath);
  const hasPreviewWindow = Boolean(previewPath);
  const usesBoundedWindow = Boolean(
    (hasPreviewWindow ||
      Boolean(media.previewPath) ||
      Boolean(media.previewWindows?.length)) &&
      !hasProxy &&
      !prefersDirectH264,
  );
  const needsPreviewWindow =
    !prefersDirectH264 && !hasProxy && !hasPreviewWindow;
  const sourcePath = hasProxy
    ? media.proxyPath!
    : prefersDirectH264
      ? media.originalPath
      : hasPreviewWindow
        ? previewPath
        : media.originalPath;
  const src =
    needsPreviewWindow || !sourcePath
      ? ""
      : videoPlaybackSrc(input.previewOrigin, sourcePath);
  const bounded = usesBoundedWindow && hasPreviewWindow;
  const startSec = bounded
    ? Math.max(0, (input.startMs - windowStartMs) / 1000)
    : input.startMs / 1000;
  const endSec = bounded
    ? Math.max(startSec + 0.1, (input.endMs - windowStartMs) / 1000)
    : Math.max(startSec + 0.1, input.endMs / 1000);
  return {
    sourcePath: needsPreviewWindow ? "" : sourcePath,
    src,
    range: { startSec, endSec },
    needsPreviewWindow,
    usesBoundedWindow,
    windowStartMs,
  };
}

export function galleryAssemblyLayout(
  edit: GalleryCardEdit,
  media: MediaAsset | null,
  aspect: GalleryAspect,
): AssemblyLayout {
  const composition = defaultGalleryComposition(media);
  const sanitized = sanitizeGalleryCardEdit(edit, media);
  const geometry = galleryEditGeometry(sanitized, media);
  const portraitLayout = resolvePortraitLayout({
    requested: sanitized.layout,
    facecam: sanitized.facecam,
    geometry,
  });
  const layout = aspect === "horizontal" ? "full" : portraitLayout;
  const framingCrop = gameplayCropForFraming(sanitized.gameplayFraming);
  return {
    ...composition,
    layout,
    facecam: sanitized.facecam,
    cameraSize: sanitized.cameraSize ?? composition.cameraSize,
    cameraX: sanitized.cameraX ?? composition.cameraX,
    cameraY: sanitized.cameraY ?? composition.cameraY,
    placementMode: sanitized.placementMode ?? composition.placementMode,
    gameplay:
      layout === "gameplay"
        ? framingCrop || "0,0,100,100"
        : framingCrop || composition.gameplay,
    captionPosition: composition.captionPosition,
  };
}

export function galleryExportLayout(
  layout: AssemblyLayout["layout"],
  aspect: GalleryAspect,
  facecam = "",
  geometry: MediaAsset["webcamGeometry"] = null,
): "full" | "balanced" | "floating" | "gameplay" {
  if (aspect === "horizontal") {
    return "full";
  }
  return resolvePortraitLayout({
    requested: layout,
    facecam,
    geometry:
      validStoredCrop(facecam) && !geometry
        ? {
            crop: validStoredCrop(facecam) ?? facecam,
            confidence: "high",
            source: "manual",
          }
        : geometry,
  });
}

export function galleryBatchExportIds(
  cards: GalleryCard[],
  selectedIds: readonly string[],
): string[] {
  const selected = new Set(selectedIds);
  const chosen = cards.filter((card) => selected.has(card.momentId));
  if (chosen.length > 0) {
    return chosen.map((card) => card.momentId);
  }
  return cards
    .filter((card) => card.decision === "approved")
    .map((card) => card.momentId);
}

export function libraryDecisionForGallery(
  decision: GalleryDecision | null,
): "approved" | "rejected" | null {
  if (decision === "approved") {
    return "approved";
  }
  if (decision === "passed") {
    return "rejected";
  }
  return null;
}
