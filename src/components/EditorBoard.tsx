import { convertFileSrc } from "@tauri-apps/api/core";
import {
  needsLoopbackPlaybackPrep,
  videoPlaybackSrc,
} from "../lib/mediaPlaybackUrl";
import { resolveHasSourcePlaybackMount } from "../lib/recordingReviewRegression";
import {
  canDirectH264LoopbackPlayback,
  isHeavyProjectMedia,
} from "../lib/clipPlayback";
import {
  mediaForbidsProcessingRestart,
  projectMediaForbidsRestart,
} from "../lib/mediaRestartPolicy";
import {
  PREVIEW_WINDOW_MS,
  type PreviewRequestToken,
  adjacentPrefetchSourceMs,
  alignPreviewWindowStart,
  cancelObsoletePreviewSchedule,
  nextPreviewRequestToken,
  previewTimeSecToSourceMs,
  previewWindowCovers,
  resolveBoundedPlaybackAction,
  resolveBoundedSeekPlan,
  shouldAcceptPreparedWindow,
  sourceMsToPreviewTimeSec,
} from "../lib/previewWindow";
import {
  createPreviewWindowCache,
  lookupPreviewWindowCache,
  touchPreviewWindowCache,
  type PreviewWindowCache,
} from "../lib/previewWindowCache";
import {
  createPreviewPrepareQueue,
  enqueuePreviewPrepare,
  finishPreviewPrepare,
  type PreviewPrepareQueue,
} from "../lib/previewPrepareQueue";
import {
  buildLongformPlaybackSession,
  readLongformPlaybackSession,
  reconcileLongformSessionOnReopen,
  writeLongformPlaybackSession,
} from "../lib/longformPlaybackSession";
import { CompatibleVideo } from "./CompatibleVideo";
import { CompositionCanvas } from "./CompositionCanvas";
import { TippyMascot } from "./TippyMascot";
import { Waveform } from "./Waveform";
import { cameraBorderSignature, matchesCameraBorder, suggestCameraInset } from "../lib/cameraLayout";
import { AdaptivePreview } from "./AdaptivePreview";
import { matchingCompositionProfile, readCompositionProfiles, saveCompositionProfile, sourceGeometry } from "../lib/compositionProfile";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import {
  cancelDirectorRender,
  guardGetSnapshot,
  pickVideo,
  revealLibraryAsset,
  sampleSourceLayout,
} from "../api";
import {
  formatFindAiGuardRefusal,
  formatLongformProgressLabel,
  shouldUseLongformFindAi,
} from "../lib/longformAnalysisProgress";
import { formatDuration } from "../lib/format";
import {
  IMPORT_PROBE_INCOMPLETE,
  isMediaProbeIncomplete,
} from "../lib/mediaImportProbe";
import {
  isMediaOnlyImportJobType,
  isOpenImportJobState,
} from "../lib/mediaOnlyImport";
import {
  STUDIO_ASPECTS,
  collectSnapPoints,
  isPlaceholderCaption,
  isVideoTrackId,
  normalizeStudioAspect,
  readTrackFlags,
  snapTimelineMs,
  type StudioAspect,
  type TrackFlagMap,
} from "../lib/studioControls";
import {
  NO_CONTENT_TO_PLAY,
  compositionDurationMs,
  compositionVideoClips,
  hasPlayableContent,
  resolveCompositionAt,
} from "../lib/timelineCompositionPlayback";
import {
  applySafeStudioLayout,
  captionFromMoment,
  DIRECTOR_PRESETS,
  nextStudioLayout,
} from "../lib/studioLayout";
import { timelineRulerMarks } from "../lib/timelineRuler";
import { resolveTrimAtPlayhead } from "../lib/trimAtPlayhead";
import {
  defaultAssemblyLayout,
  resetAssemblyToAutomatic,
} from "../lib/exportCompositionSpec";
import {
  COMPOSITION_PREVIEW_UNAVAILABLE,
  compositionPaneMountsPlayer,
  editorNoteTone,
  openCompositionReviewAfterManualClip,
  resolveCompositionPreviewMount,
} from "../lib/compositionPreview";
import { prepareGenerate, previewAndRenderSpec } from "../lib/generateComposition";
import {
  captionFrameAt,
  captionPreviewTokens,
  clipRelativeWordsFromTranscript,
} from "../lib/captionPreview";
import {
  GENERATE_SAVED_NOTE,
  registeredGenerateOutputPath,
} from "../lib/generateOutputFolder";
import {
  resolveWebcamGeometry,
  validStoredCrop,
  WEBCAM_MISSING_PROMPT,
} from "../lib/webcamGeometry";
import {
  RECORDING_PLAYBACK_READINESS_LABEL,
  resolveRecordingPlaybackReadiness,
  sourceValidatedAllowsFindAi,
} from "../lib/recordingPlaybackReadiness";
import {
  cancelledCanonicalIsResumable,
  formatCancelledResumeProgress,
  formatResumeAnalysisLabel,
  type LongformCheckpointProgress,
} from "../lib/longformCancelResume";
import { longformCheckpointProgress } from "../api";
import { jobForbidsRestart } from "../lib/mediaRestartPolicy";
import {
  SHOW_ADVANCED_EDITOR,
  V1_RECORDING_REVIEW,
  isV1StudioTool,
  usesRecordingSourcePlayback,
} from "../lib/v1ClippingSurface";
import type { AssemblyLayout, EditorClip, EngineIdentity, IndependentSource, Project, TimelineEdit, WebcamSource } from "../types";

type TrackTone = "overlay" | "video" | "captions" | "main" | "audio" | "sticker";

const TRACKS = [
  { id: "v1", label: "Gameplay" },
  { id: "a1", label: "Source audio" },
] as const;

const PUNCH_MS = 800;
const DEFAULT_COMPOSITION: AssemblyLayout = defaultAssemblyLayout();
const TIMELINE_HEIGHT_KEY = "studio-timeline-height";
const PROFILE_KEY = "tippy-creator-layouts-by-source";
const LEGACY_PROFILE_KEY = "tippy-creator-layout";

interface EditorBoardProps {
  project: Project;
  previewOrigin: string;
  dataDir?: string;
  onEdit: (edit: TimelineEdit) => Promise<void>;
  onRequestPreviewWindow?: (mediaId: string, startMs?: number, prefetch?: boolean) => Promise<void>;
  onRequestPlaybackProxy?: (mediaId: string) => Promise<void>;
  onFindAiHighlights?: () => Promise<void>;
  /** Resume user-cancelled long-form from durable checkpoint (same job id). */
  onResumeAnalysis?: () => Promise<void>;
  onExportAssembly: (orientation: "horizontal" | "vertical", settings: AssemblyLayout, previewOnly?: boolean) => Promise<Project>;
  engineIdentity?: EngineIdentity | null;
  /** Full Edit Clip workspace chrome (dual previews + side tools). */
  studio?: boolean;
}

export function EditorBoard({
  project,
  previewOrigin,
  dataDir = "",
  onEdit,
  onRequestPreviewWindow,
  onRequestPlaybackProxy,
  onFindAiHighlights,
  onResumeAnalysis,
  onExportAssembly,
  engineIdentity = null,
  studio = false,
}: EditorBoardProps) {
  const sequence =
    project.sequences.find(
      (item) => item.variation === "" && item.momentId === "",
    ) ?? null;
  const media = project.media[0] ?? null;
  const videoRef = useRef<HTMLVideoElement>(null);
  const timelineRef = useRef<HTMLDivElement>(null);
  const playbackFrame = useRef(0);
  const syncFrame = useRef<(video: HTMLVideoElement) => void>(() => undefined);
  const previewRequestTimer = useRef<number | null>(null);
  const pendingPreviewMs = useRef<number | null>(null);
  const pendingSeekMs = useRef<number | null>(null);
  const pendingResumePlaying = useRef(false);
  const activePreviewRequest = useRef<PreviewRequestToken | null>(null);
  const previewWindowCache = useRef<PreviewWindowCache>(createPreviewWindowCache());
  const previewPrepareQueue = useRef<PreviewPrepareQueue>(createPreviewPrepareQueue());
  const scrubbing = useRef(false);
  const longformSessionHydrated = useRef("");
  const [timelineHeight, setTimelineHeight] = useState(() => Math.min(640, Math.max(240, Number(localStorage.getItem(TIMELINE_HEIGHT_KEY)) || 320)));
  const [timelineZoom, setTimelineZoom] = useState(100);
  useEffect(() => { localStorage.setItem(TIMELINE_HEIGHT_KEY, String(timelineHeight)); }, [timelineHeight]);
  const [studioTool, setStudioTool] = useState<"ai" | "captions" | "layouts">("ai");
  const visibleStudioTool: "ai" | "captions" | "layouts" =
    SHOW_ADVANCED_EDITOR || isV1StudioTool(studioTool) ? studioTool : "ai";
  const selectStudioTool = (id: "ai" | "captions" | "layouts") => {
    if (!SHOW_ADVANCED_EDITOR && !isV1StudioTool(id)) {
      setStudioTool("ai");
      return;
    }
    setStudioTool(id);
  };
  const [isPlaying, setIsPlaying] = useState(false);
  const [volume, setVolume] = useState(0.8);
  const [playhead, setPlayhead] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const [note, setNote] = useState("");
  const [revealPath, setRevealPath] = useState<string | null>(null);
  const snapKey = `tippy-snap-${project.projectId}`;
  const trackKey = `tippy-tracks-${project.projectId}`;
  const [snapEnabled, setSnapEnabled] = useState(() => localStorage.getItem(snapKey) === "1");
  const [trackFlags, setTrackFlags] = useState<TrackFlagMap>(() => {
    try {
      return readTrackFlags(JSON.parse(localStorage.getItem(trackKey) ?? "{}"));
    } catch {
      return readTrackFlags(null);
    }
  });
  useEffect(() => {
    localStorage.setItem(snapKey, snapEnabled ? "1" : "0");
  }, [snapKey, snapEnabled]);
  useEffect(() => {
    localStorage.setItem(trackKey, JSON.stringify(trackFlags));
  }, [trackKey, trackFlags]);
  const caption = sequence?.captions[0] ?? null;
  const [captionText, setCaptionText] = useState(caption?.text ?? "");
  const [captionStart, setCaptionStart] = useState(caption?.startMs ?? 0);
  const [captionEnd, setCaptionEnd] = useState(caption?.endMs ?? 2000);
  const [overlayText, setOverlayText] = useState(sequence?.editor.overlayText ?? "");
  const [overlayStart, setOverlayStart] = useState(0);
  const [overlayEnd, setOverlayEnd] = useState(2000);

  useEffect(() => {
    setCaptionText(caption?.text ?? "");
    setCaptionStart(caption?.startMs ?? 0);
    setCaptionEnd(caption?.endMs ?? 2000);
  }, [caption?.captionId, caption?.text, caption?.startMs, caption?.endMs]);

  useEffect(() => {
    setOverlayText(sequence?.editor.overlayText ?? "");
    setOverlayStart(sequence?.editor.overlayStartMs ?? 0);
    setOverlayEnd(sequence?.editor.overlayEndMs || 2000);
  }, [sequence?.sequenceId, sequence?.editor.overlayText, sequence?.editor.overlayStartMs, sequence?.editor.overlayEndMs]);

  const clips = sequence?.editor.clips ?? [];
  /** Visual spine of the edited composition (all video tracks), not V1-only. */
  const primaryClips = compositionVideoClips(clips);
  const compositionEndMs = Math.max(
    compositionDurationMs(clips),
    project.originEncounterId ? 0 : media?.probe?.durationMs ?? 0,
    1000,
  );
  const [exporting, setExporting] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewBlocked, setPreviewBlocked] = useState("");
  const [findAiBusy, setFindAiBusy] = useState(false);
  const [resumeAnalysisBusy, setResumeAnalysisBusy] = useState(false);
  const [longformProgressLabel, setLongformProgressLabel] = useState("");
  const [checkpointProgress, setCheckpointProgress] =
    useState<LongformCheckpointProgress | null>(null);
  const [playbackVerified, setPlaybackVerified] = useState(false);
  const [playbackElementFailed, setPlaybackElementFailed] = useState(false);
  const handleSourcePlaybackVerified = useCallback((verified: boolean) => {
    if (verified) {
      setPlaybackVerified(true);
      setPlaybackElementFailed(false);
    }
  }, []);
  const mediaDurationSec = (media?.probe?.durationMs ?? 0) / 1000;
  const usesLongformFindAi = shouldUseLongformFindAi(mediaDurationSec);
  const cancelledCanonical = project.jobs.find(
    (job) => job.type === "canonical_vod_job" && job.state === "cancelled",
  );
  const canResumeCancelledAnalysis = Boolean(
    onResumeAnalysis &&
      cancelledCanonical &&
      cancelledCanonicalIsResumable({
        job: cancelledCanonical,
        progress: checkpointProgress,
      }) &&
      !jobForbidsRestart(cancelledCanonical),
  );
  useEffect(() => {
    if (!media || !cancelledCanonical) {
      setCheckpointProgress(null);
      return;
    }
    let cancelled = false;
    void longformCheckpointProgress(project.projectId, media.mediaId)
      .then((dto) => {
        if (cancelled || !dto) return;
        setCheckpointProgress({
          lastCompletedIndex: dto.lastCompletedIndex,
          windowCount: dto.windowCount,
          status: dto.status,
          exitReason: dto.exitReason,
        });
      })
      .catch(() => {
        if (!cancelled) setCheckpointProgress(null);
      });
    return () => {
      cancelled = true;
    };
  }, [media?.mediaId, project.projectId, cancelledCanonical?.jobId, cancelledCanonical?.state]);
  useEffect(() => {
    if (!findAiBusy || !usesLongformFindAi) {
      setLongformProgressLabel("");
      return;
    }
    let cancelled = false;
    const startedAt = Date.now();
    const tick = async () => {
      const snap = await guardGetSnapshot();
      if (cancelled || !snap) return;
      const stageBit = snap.processingStage ?? "Long-form analysis running";
      const admissionDenied = /guard refused|admission denied/i.test(stageBit);
      const elapsedSec = Math.floor((Date.now() - startedAt) / 1000);
      const elapsedLabel =
        elapsedSec >= 60
          ? `${Math.floor(elapsedSec / 60)}m ${(elapsedSec % 60).toString().padStart(2, "0")}s`
          : `${elapsedSec}s`;
      const label = formatLongformProgressLabel({
        windowIndex:
          snap.analysisWindowsCompleted != null ? snap.analysisWindowsCompleted : null,
        windowTotal: snap.analysisWindowsTotal ?? null,
        provider: snap.activeAiProvider ?? null,
        providerState: null,
        stage: stageBit,
        checkpointLabel: snap.lastVerifiedCheckpoint ?? null,
        admissionDenied,
        admissionMessage: admissionDenied ? stageBit : null,
        cancelled: false,
        complete: false,
        elapsedLabel,
      });
      setLongformProgressLabel(label);
      if (admissionDenied) setNote(stageBit);
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [findAiBusy, usesLongformFindAi]);
  const autoPreviewKey = useRef("");
  const coverSyncKey = useRef("");
  const lastPrefetchWindowStart = useRef<number | null>(null);
  const compositionKey = `tippy-assembly-${project.projectId}`;
  const persistedSequence = project.sequences.find(
    (sequence) => !sequence.variation && !sequence.momentId,
  );
  const [composition, setComposition] = useState<AssemblyLayout>(() => {
    const storedCrop = validStoredCrop(media?.webcamGeometry?.crop ?? "");
    try {
      if (persistedSequence?.assemblyLayout) {
        const fromSequence = { ...DEFAULT_COMPOSITION, ...persistedSequence.assemblyLayout };
        return {
          ...fromSequence,
          facecam: validStoredCrop(fromSequence.facecam) || storedCrop || "",
        };
      }
      const fromLocal = {
        ...DEFAULT_COMPOSITION,
        ...JSON.parse(localStorage.getItem(compositionKey) ?? "{}"),
      };
      return {
        ...fromLocal,
        facecam: validStoredCrop(fromLocal.facecam) || storedCrop || "",
      };
    } catch {
      return storedCrop
        ? { ...DEFAULT_COMPOSITION, facecam: storedCrop }
        : DEFAULT_COMPOSITION;
    }
  });
  useEffect(() => {
    localStorage.setItem(compositionKey, JSON.stringify(composition));
    if (!studio) {
      return;
    }
    const handle = window.setTimeout(() => {
      void onEdit({ op: "set_assembly_layout", kind: JSON.stringify(composition) });
    }, 500);
    return () => window.clearTimeout(handle);
  }, [composition, compositionKey, onEdit, studio]);
  const geometry = sourceGeometry(media?.probe);
  const [profiles, setProfiles] = useState(() => readCompositionProfiles(localStorage.getItem(PROFILE_KEY)));
  const [legacyProfile] = useState<Partial<AssemblyLayout> | null>(() => {
    try {
      const value = JSON.parse(localStorage.getItem(LEGACY_PROFILE_KEY) ?? "null");
      return value && typeof value.layout === "string" ? value : null;
    } catch { return null; }
  });
  const savedProfile = matchingCompositionProfile(profiles, geometry);
  const [checkingLayout, setCheckingLayout] = useState(false);
  const [insetSuggestion, setInsetSuggestion] = useState<string | null>(null);
  const independentCamera = Boolean(composition.cameraSource && !composition.cameraSource.hidden);
  const usesCamera = !composition.cameraSource && ["gaming", "gameplay-heavy", "balanced", "floating"].includes(composition.layout);
  function changeLayer(key: "cameraSource" | "audioSource", change: Partial<IndependentSource>) {
    setComposition(previous => {
      const current = previous[key];
      return current ? { ...previous, [key]: { ...current, ...change } } : previous;
    });
  }

  async function chooseLayer(key: "cameraSource" | "audioSource") {
    try {
      const path = await pickVideo(key === "audioSource");
      if (path) setComposition(previous => ({ ...previous, [key]: { path, offsetMs: 0 } }));
    } catch (error) { setNote(String(error)); }
  }
  const rendered = project.exports.filter((item) => item.sequenceId === sequence?.sequenceId).at(-1);
  const duration = Math.max(compositionEndMs, ...clips.map((clip) => clipEnd(clip)), 1000);
  const selected =
    clips.find((clip) => clip.clipId === selectedId) ??
    primaryClips[0] ??
    clips.find((clip) => isVideoTrackId(clip.track)) ??
    null;
  const selectedMoment =
    project.moments.find(
      (moment) =>
        moment.mediaId === selected?.mediaId &&
        playhead >= moment.startMs &&
        playhead < moment.endMs,
    ) ??
    project.moments.find((moment) => /recommended/i.test(moment.category)) ??
    project.moments[0] ??
    null;
  const sourceDuration = project.media.find((item) => item.mediaId === selected?.mediaId)?.probe?.durationMs ?? 0;
  const earliestStart = selected ? Math.max(0, selected.sourceInMs - selected.timelineInMs) : 0;
  const sourceAtPlayhead = selected ? selected.sourceInMs + Math.round(playhead) - selected.timelineInMs : 0;
  const captionWords = clipRelativeWordsFromTranscript({
    segments: project.transcript?.segments ?? [],
    sourceInMs: selected?.sourceInMs ?? 0,
    sourceOutMs: selected?.sourceOutMs ?? 0,
  });
  const captionFrame = selected
    ? captionFrameAt(captionWords, Math.max(0, playhead - selected.timelineInMs) / 1000)
    : null;
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const savingTrim = useRef(false);

  useEffect(() => {
    setTrimStart(selected?.sourceInMs ?? 0);
    setTrimEnd(selected?.sourceOutMs ?? 0);
  }, [selected?.clipId, selected?.sourceInMs, selected?.sourceOutMs]);

  const audio =
    clips.find((clip) => clip.clipId === selectedId && isAudio(clip.track)) ??
    clips.find((clip) => clip.track === "a1") ??
    null;
  const punching =
    Boolean(sequence?.editor.punchIn) &&
    playhead >= (sequence?.editor.punchInMs ?? 0) &&
    playhead < (sequence?.editor.punchInMs ?? 0) + PUNCH_MS;
  const showCaption =
    trackFlags.captions.visible &&
    (Boolean(captionFrame?.activeWord) ||
      (caption != null &&
        !isPlaceholderCaption(caption.text) &&
        playhead >= caption.startMs &&
        playhead < caption.endMs));
  const showOverlay =
    (sequence?.editor.overlayText.trim().length ?? 0) > 0 &&
    trackFlags.overlay.visible &&
    playhead >= (sequence?.editor.overlayStartMs ?? 0) &&
    playhead < (sequence?.editor.overlayEndMs ?? 0);
  const heavySource = isHeavyProjectMedia({
    durationMs: media?.probe?.durationMs,
    sizeBytes: media?.probe?.sizeBytes,
    sourceBytes: media?.sourceBytes,
  });
  const [failedDirect, setFailedDirect] = useState<string>();
  const prefersDirectH264 = !heavySource && failedDirect !== media?.mediaId && canDirectH264LoopbackPlayback({
    videoCodec: media?.probe?.videoCodec,
    audioCodec: media?.probe?.audioCodec,
    durationMs: media?.probe?.durationMs,
    sizeBytes: media?.probe?.sizeBytes ?? media?.sourceBytes,
  });
  const hasProxy = Boolean(media?.proxyPath);
  const hasPreviewWindow = Boolean(media?.previewPath);
  /** Bounded windows only when we cannot stream the H.264 original via `/v/`. */
  const directAsset = prefersDirectH264 && !hasProxy && navigator.userAgent.includes("Windows");
  const needsBoundedPreview = !prefersDirectH264 && !hasProxy && !hasPreviewWindow;
  const usesBoundedWindow = Boolean(
    hasPreviewWindow && !hasProxy && !prefersDirectH264,
  );
  const previewWindowStartMs = usesBoundedWindow ? (media?.previewWindowStartMs ?? 0) : 0;
  const managedPath = media
    ? hasProxy
      ? media.proxyPath!
      : prefersDirectH264
        ? null
        : hasPreviewWindow
          ? media.previewPath!
          : null
    : null;
  const preview = media
    ? managedPath
      ? videoPlaybackSrc(previewOrigin, managedPath)
      : directAsset
        ? convertFileSrc(media.originalPath)
      : needsBoundedPreview
        ? ""
        : needsLoopbackPlaybackPrep(previewOrigin, dataDir, media.originalPath)
          ? ""
          : videoPlaybackSrc(previewOrigin, media.originalPath)
    : "";
  const previewSourcePath = media ? managedPath ?? media.originalPath : "";
  const importJob = project.jobs.find(
    (job) =>
      job.mediaId === media?.mediaId &&
      isMediaOnlyImportJobType(job.type) &&
      isOpenImportJobState(job.state),
  );
  const importPreparing = Boolean(importJob);
  const probeIncomplete = Boolean(
    media && isMediaProbeIncomplete(project.jobs, media.mediaId, media.probe),
  );
  const importBlockedMessage = probeIncomplete ? IMPORT_PROBE_INCOMPLETE : NO_CONTENT_TO_PLAY;
  const importProgressPct = Math.round(Math.max(0, Math.min(1, importJob?.progress ?? 0)) * 100);
  const importStatusLabel =
    importJob?.type === "create_thumbnail"
      ? "Creating thumbnail…"
      : importJob
        ? "Reading media metadata…"
        : "";
  const failedImportJob = project.jobs.find(
    (job) =>
      job.mediaId === media?.mediaId &&
      isMediaOnlyImportJobType(job.type) &&
      job.state === "failed",
  );
  const playbackDeferred = Boolean(
    media &&
      (importPreparing ||
        probeIncomplete ||
        failedImportJob ||
        needsBoundedPreview),
  );
  const awaitingLoopbackPrep =
    Boolean(media) &&
    !playbackDeferred &&
    !preview &&
    needsLoopbackPlaybackPrep(previewOrigin, dataDir, previewSourcePath);
  const hasSourcePlaybackMount = resolveHasSourcePlaybackMount({
    hasMedia: Boolean(media),
    playbackDeferred,
    preview,
    previewOrigin,
    dataDir,
    previewSourcePath,
  });
  const previewJob = project.jobs.find(
    (job) =>
      job.mediaId === media?.mediaId &&
      job.type === "create_preview_window" &&
      job.state !== "completed" &&
      job.state !== "failed" &&
      job.state !== "cancelled",
  );
  const previewPreparing = Boolean(previewJob && !managedPath);
  const previewProgressPct = Math.round(Math.max(0, Math.min(1, previewJob?.progress ?? 0)) * 100);
  const failedPreviewJob = project.jobs.find(
    (job) =>
      job.mediaId === media?.mediaId &&
      job.type === "create_preview_window" &&
      job.state === "failed",
  );
  useEffect(() => {
    setPlaybackVerified(false);
    setPlaybackElementFailed(false);
  }, [media?.mediaId, preview]);
  const playbackReadiness = resolveRecordingPlaybackReadiness({
    hasMedia: Boolean(media),
    probeComplete: Boolean(media?.probe) && !probeIncomplete,
    importPreparing,
    previewPreparing: previewPreparing || previewBusy,
    heavyOffline: needsBoundedPreview,
    compatibleState: playbackElementFailed
      ? "failed"
      : playbackVerified
        ? "ready"
        : importPreparing || previewPreparing || previewBusy
          ? "working"
          : "ready",
    element: {
      verified: playbackVerified,
      failed: playbackElementFailed,
      preparing: importPreparing || previewPreparing || previewBusy,
    },
    intelligence: null,
  });
  const playbackReadinessLabel = RECORDING_PLAYBACK_READINESS_LABEL[playbackReadiness];
  const clipReviewActive =
    !V1_RECORDING_REVIEW ||
    Boolean(selectedId && clips.some((clip) => clip.clipId === selectedId));
  const recordingSourcePlayback = usesRecordingSourcePlayback(clipReviewActive);
  const sourceReviewDuration = Math.max(media?.probe?.durationMs ?? 0, duration);
  const compositionPreview = resolveCompositionPreviewMount({
    clipReviewActive,
    hasSourcePlaybackMount,
    previewFailed: playbackElementFailed,
    hasPlayableClip: primaryClips.length > 0,
    playheadMs: playhead,
    selectedClip: selected,
  });
  const exportSpec = previewAndRenderSpec(composition);
  useEffect(() => {
    if (!clipReviewActive || !selected) {
      return;
    }
    const next =
      compositionPreview.kind === "player"
        ? compositionPreview.playheadMs
        : selected.timelineInMs;
    seek(next);
  }, [clipReviewActive, selected?.clipId]);
  // Sticky forbidden-oversized cancel: no preview/proxy restart at all.
  const stickyRestartForbidden = Boolean(
    media && mediaForbidsProcessingRestart(project.jobs, media.mediaId),
  );
  // >=8GB blocks full-proxy / job retry; bounded preview window may still be Guard-admitted
  // unless sticky-forbidden.
  const proxyRestartForbidden = Boolean(
    media &&
      projectMediaForbidsRestart({
        sourceBytes: media.sourceBytes ?? media.probe?.sizeBytes ?? null,
        sizeBytes: media.probe?.sizeBytes ?? null,
        jobs: project.jobs,
        mediaId: media.mediaId,
      }),
  );
  const restartForbidden = stickyRestartForbidden;
  const latest = project.tippyContext.versions.at(-1);

  function beginPreviewRequest(sourceMs: number): PreviewRequestToken {
    const token = nextPreviewRequestToken(
      activePreviewRequest.current?.generation ?? 0,
      sourceMs,
      sourceReviewDuration,
    );
    activePreviewRequest.current = token;
    return token;
  }

  async function ensurePreviewWindow(sourceMs: number, options?: { manual?: boolean }) {
    if (!media || !onRequestPreviewWindow) {
      setNote("Preview request is unavailable in this workspace.");
      return;
    }
    if (restartForbidden) {
      setNote("This recording stays offline. Tippy will not reopen or process it.");
      return;
    }
    if (previewBlocked && !options?.manual) return;
    const cached = lookupPreviewWindowCache(previewWindowCache.current, sourceMs);
    if (
      cached &&
      media.previewPath === cached.path &&
      previewWindowStartMs === cached.windowStartMs
    ) {
      pendingSeekMs.current = sourceMs;
      return;
    }
    const token = beginPreviewRequest(sourceMs);
    previewPrepareQueue.current = enqueuePreviewPrepare(
      previewPrepareQueue.current,
      token,
    );
    if (previewBusy) {
      // Latest seek wins — in-flight prepare is superseded by generation/queue.
      setNote("Updating preview target…");
      return;
    }
    setPreviewBusy(true);
    setPreviewBlocked("");
    setNote("Preparing preview…");
    try {
      await onRequestPreviewWindow(media.mediaId, Math.max(0, Math.round(token.sourceMs)));
      if (activePreviewRequest.current?.generation !== token.generation) {
        return;
      }
      setNote("Preview request admitted — preparing bounded window…");
    } catch (err: unknown) {
      if (activePreviewRequest.current?.generation !== token.generation) {
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      setPreviewBlocked(message);
      setNote(message);
      activePreviewRequest.current = null;
    } finally {
      setPreviewBusy(false);
      const finished = finishPreviewPrepare(
        previewPrepareQueue.current,
        token.generation,
      );
      previewPrepareQueue.current = finished.queue;
      if (finished.nextSourceMs != null) {
        void ensurePreviewWindow(finished.nextSourceMs, options);
      }
    }
  }

  function schedulePreviewWindow(sourceMs: number, options?: { manual?: boolean }) {
    if (options?.manual) {
      previewRequestTimer.current = cancelObsoletePreviewSchedule({
        timerId: previewRequestTimer.current,
        clearTimer: (id) => window.clearTimeout(id),
      });
      void ensurePreviewWindow(sourceMs, options);
      return;
    }
    pendingPreviewMs.current = sourceMs;
    previewRequestTimer.current = cancelObsoletePreviewSchedule({
      timerId: previewRequestTimer.current,
      clearTimer: (id) => window.clearTimeout(id),
    });
    // Generation bumps when ensurePreviewWindow runs so rapid scrub keeps the latest target.
    previewRequestTimer.current = window.setTimeout(() => {
      previewRequestTimer.current = null;
      const next = pendingPreviewMs.current;
      pendingPreviewMs.current = null;
      if (next != null) void ensurePreviewWindow(next);
    }, 180);
  }

  useEffect(() => () => {
    previewRequestTimer.current = cancelObsoletePreviewSchedule({
      timerId: previewRequestTimer.current,
      clearTimer: (id) => window.clearTimeout(id),
    });
  }, []);

  function handleBoundedElementEnded() {
    if (!usesBoundedWindow) {
      pausePlaybackClock();
      return;
    }
    const sourceMs = previewTimeSecToSourceMs(
      videoRef.current?.currentTime ?? PREVIEW_WINDOW_MS / 1000,
      previewWindowStartMs,
    );
    const action = resolveBoundedPlaybackAction({
      sourceMs,
      sourceDurationMs: sourceReviewDuration,
      windowStartMs: previewWindowStartMs,
      elementEnded: true,
    });
    if (action.kind === "source_ended") {
      pausePlaybackClock();
      setPlayhead(sourceReviewDuration);
      setNote("");
      return;
    }
    if (action.kind === "prepare_window") {
      pendingSeekMs.current = action.sourceMs;
      pendingResumePlaying.current = true;
      pausePlaybackClock();
      setPlayhead(action.sourceMs);
      setNote("Loading next preview window…");
      // Hand off immediately at natural playback boundaries. Only scrub input needs debounce.
      void ensurePreviewWindow(action.sourceMs);
    }
  }

  useEffect(() => {
    if (!media || !onRequestPreviewWindow) return;
    if (importPreparing) return;
    if (!needsBoundedPreview || managedPath || previewPreparing || previewBusy) return;
    if (previewBlocked) return;
    const key = `${project.projectId}:${media.mediaId}`;
    if (autoPreviewKey.current === key) return;
    autoPreviewKey.current = key;
    const clip = primaryClips.find((item) => playhead < clipEnd(item)) ?? primaryClips[0];
    const sourceMs = clip
      ? clip.sourceInMs + Math.max(0, playhead - clip.timelineInMs)
      : playhead;
    schedulePreviewWindow(sourceMs);
  }, [
    media?.mediaId,
    project.projectId,
    needsBoundedPreview,
    managedPath,
    importPreparing,
    previewPreparing,
    previewBusy,
    previewBlocked,
    onRequestPreviewWindow,
  ]);

  // Scrubber/source sync: if an attached window does not cover the playhead,
  // open the covering window (do not leave UI at 0:00 against an EOF preview).
  useEffect(() => {
    if (!media || !onRequestPreviewWindow) return;
    if (importPreparing || previewPreparing || previewBusy || previewBlocked) return;
    if (!usesBoundedWindow || !managedPath) return;
    const clip = primaryClips.find((item) => playhead < clipEnd(item)) ?? primaryClips[0];
    const sourceMs = clip
      ? clip.sourceInMs + Math.max(0, playhead - clip.timelineInMs)
      : playhead;
    if (previewWindowCovers(sourceMs, previewWindowStartMs, PREVIEW_WINDOW_MS)) {
      coverSyncKey.current = "";
      return;
    }
    const aligned = alignPreviewWindowStart(sourceMs, sourceReviewDuration);
    const key = `${project.projectId}:${media.mediaId}:${aligned}`;
    if (coverSyncKey.current === key) return;
    coverSyncKey.current = key;
    schedulePreviewWindow(sourceMs);
  }, [
    media?.mediaId,
    project.projectId,
    usesBoundedWindow,
    managedPath,
    playhead,
    previewWindowStartMs,
    sourceReviewDuration,
    importPreparing,
    previewPreparing,
    previewBusy,
    previewBlocked,
    onRequestPreviewWindow,
  ]);

  useEffect(() => {
    if (!managedPath) return;
    if (
      usesBoundedWindow &&
      !shouldAcceptPreparedWindow({
        active: activePreviewRequest.current,
        arrivedWindowStartMs: previewWindowStartMs,
        acceptCoveringWindow: true,
      })
    ) {
      return;
    }
    if (usesBoundedWindow && media?.previewPath) {
      previewWindowCache.current = touchPreviewWindowCache(
        previewWindowCache.current,
        previewWindowStartMs,
        media.previewPath,
        activePreviewRequest.current?.generation ?? 0,
      );
    }
    activePreviewRequest.current = null;
    setPreviewBlocked("");
    setPreviewBusy(false);
    setNote("Preview ready — play, scrub, and seek; scrubbing outside this window loads the next segment.");
    if (
      usesBoundedWindow &&
      onRequestPreviewWindow &&
      lastPrefetchWindowStart.current !== previewWindowStartMs
    ) {
      lastPrefetchWindowStart.current = previewWindowStartMs;
      const neighbors = adjacentPrefetchSourceMs({
        windowStartMs: previewWindowStartMs,
        sourceDurationMs: sourceReviewDuration,
        guardAllowsPrefetch: !previewBlocked && !restartForbidden,
      });
      const neighbor = neighbors[0];
      if (
        neighbor != null &&
        !lookupPreviewWindowCache(previewWindowCache.current, neighbor)
      ) {
        // Background work must not change the active preview.
        void onRequestPreviewWindow(media.mediaId, neighbor, true).catch(() => {
          lastPrefetchWindowStart.current = null;
        });
      }
    }
    const resumeMs = pendingSeekMs.current;
    const shouldResume = pendingResumePlaying.current;
    pendingSeekMs.current = null;
    pendingResumePlaying.current = false;
    if (resumeMs == null) return;
    window.requestAnimationFrame(() => {
      seek(resumeMs, { snap: false });
      if (!shouldResume) return;
      const video = videoRef.current;
      if (!video) return;
      video.muted = composition.audioMuted || volume <= 0;
      video.volume = volume;
      void video
        .play()
        .then(() => {
          setIsPlaying(true);
          monitorPlayback(video);
        })
        .catch(() => {
          pausePlaybackClock();
          setNote("Video playback could not resume after the preview window loaded.");
        });
    });
  }, [managedPath, media?.previewPath, media?.proxyPath, media?.previewWindowStartMs]);

  useEffect(() => {
    if (!media || !recordingSourcePlayback) return;
    const key = `${project.projectId}:${media.mediaId}`;
    if (longformSessionHydrated.current === key) return;
    longformSessionHydrated.current = key;
    const stored = readLongformPlaybackSession(
      window.localStorage,
      project.projectId,
      media.mediaId,
    );
    const reconciled = reconcileLongformSessionOnReopen({
      session: stored,
      sourceDurationMs: sourceReviewDuration,
    });
    if (reconciled.playheadMs > 0) {
      setPlayhead(reconciled.playheadMs);
      pendingSeekMs.current = reconciled.playheadMs;
    }
  }, [media?.mediaId, project.projectId, recordingSourcePlayback, sourceReviewDuration]);

  useEffect(() => {
    if (!media || !recordingSourcePlayback) return;
    if (sourceReviewDuration <= 0) return;
    writeLongformPlaybackSession(
      window.localStorage,
      buildLongformPlaybackSession({
        projectId: project.projectId,
        mediaId: media.mediaId,
        sourceDurationMs: sourceReviewDuration,
        sourcePlayheadMs: playhead,
      }),
    );
  }, [
    media?.mediaId,
    playhead,
    project.projectId,
    recordingSourcePlayback,
    sourceReviewDuration,
  ]);

  useEffect(() => {
    if (audio) {
      setVolume(audio.volume);
      if (videoRef.current) {
        videoRef.current.volume = audio.volume;
        videoRef.current.muted = composition.audioMuted || audio.volume <= 0;
      }
      return;
    }
    if (videoRef.current) {
      videoRef.current.volume = volume;
      videoRef.current.muted = composition.audioMuted || volume <= 0;
    }
  }, [audio?.clipId, audio?.volume, composition.audioMuted, volume]);

  function pausePlaybackClock() {
    videoRef.current?.pause();
    cancelAnimationFrame(playbackFrame.current);
    setIsPlaying(false);
  }

  function applySharedClock(sourceSec: number, playing: boolean) {
    const master = videoRef.current;
    if (!master) {
      return;
    }
    if (Math.abs(master.currentTime - sourceSec) > 0.01) {
      master.currentTime = Math.max(0, sourceSec);
    }
    if (playing && master.paused) {
      void master.play().catch(() => undefined);
    } else if (!playing && !master.paused) {
      master.pause();
    }
  }

  async function run(edit: TimelineEdit) {
    pausePlaybackClock();
    setNote("");
    try {
      await onEdit(edit);
    } catch (err: unknown) {
      setNote(err instanceof Error ? err.message : String(err));
    }
  }

  function commitTrim(start: number, end: number) {
    if (!selected || savingTrim.current || sourceDuration < 40) return;
    const startMs = Math.max(earliestStart, Math.min(sourceDuration - 40, start));
    const endMs = Math.max(startMs + 40, Math.min(sourceDuration, end));
    if (startMs === selected.sourceInMs && endMs === selected.sourceOutMs) return;
    savingTrim.current = true;
    void run({ op: "trim", clipId: selected.clipId, startMs, endMs })
      .finally(() => { savingTrim.current = false; });
  }

  function saveManualClip() {
    const gameplay =
      primaryClips.find((clip) => clip.track === "v1") ?? selected;
    if (!gameplay) {
      setNote("Import finished playback before creating a manual clip.");
      return;
    }
    const review = openCompositionReviewAfterManualClip(gameplay.clipId);
    setSelectedId(review.selectedId);
    selectStudioTool(review.studioTool);
    void run({
      op: "trim",
      clipId: gameplay.clipId,
      startMs: trimStart,
      endMs: trimEnd,
    })
      .then(() => run({ op: "save_version" }))
      .then(() => setNote(review.note))
      .catch((err: unknown) => setNote(String(err)));
  }

  function trimSelectedAtPlayhead() {
    if (!selected || sourceDuration < 40) return;
    const result = resolveTrimAtPlayhead({
      timelineInMs: selected.timelineInMs,
      sourceInMs: selected.sourceInMs,
      sourceOutMs: selected.sourceOutMs,
      playheadMs: playhead,
    });
    if (!result.ok) {
      setNote(result.note);
      return;
    }
    commitTrim(result.startMs, result.endMs);
  }

  function persistWebcamGeometry(crop: string, source: WebcamSource) {
    const geometry = resolveWebcamGeometry({
      manualCrop: source === "manual" ? crop : undefined,
      detectedCrop: source === "detected" ? crop : undefined,
      stored: source === "stored" ? media?.webcamGeometry : undefined,
      cameraShape: composition.cameraShape,
    });
    if (!geometry) {
      return;
    }
    void onEdit({ op: "set_webcam_geometry", kind: JSON.stringify(geometry) });
  }

  async function exportSequence(orientation: "horizontal" | "vertical", previewOnly = false) {
    const prepared = prepareGenerate({
      orientation,
      settings: composition,
      storedGeometry: media?.webcamGeometry,
      engine: engineIdentity,
    });
    if (!prepared.ok) {
      setRevealPath(null);
      setNote(prepared.prompt);
      return;
    }
    setExporting(true);
    setRevealPath(null);
    setNote("");
    try {
      const next = await onExportAssembly(
        orientation,
        prepared.settings,
        previewOnly,
      );
      if (!previewOnly) {
        setRevealPath(
          registeredGenerateOutputPath(next.exports, orientation),
        );
        setNote(GENERATE_SAVED_NOTE);
      }
    } catch (error) {
      setRevealPath(null);
      setNote(String(error));
    } finally {
      setExporting(false);
    }
  }

  function syncSourcePlayback(video: HTMLVideoElement) {
    if (usesBoundedWindow && !video.paused && video.currentTime * 1000 >= PREVIEW_WINDOW_MS) {
      pausePlaybackClock();
      handleBoundedElementEnded();
      return;
    }
    const sourceMs = usesBoundedWindow
      ? previewTimeSecToSourceMs(video.currentTime, previewWindowStartMs)
      : video.currentTime * 1000;
    setPlayhead(Math.min(sourceReviewDuration, Math.max(0, Math.round(sourceMs))));
  }

  function syncPlayback(video: HTMLVideoElement) {
    if (recordingSourcePlayback) {
      syncSourcePlayback(video);
      return;
    }
    const sourceMs = usesBoundedWindow
      ? previewTimeSecToSourceMs(video.currentTime, previewWindowStartMs)
      : video.currentTime * 1000;
    const clip = primaryClips.find((item) => sourceMs >= item.sourceInMs - 1 && sourceMs < item.sourceOutMs - 1);
    if (clip) {
      setPlayhead(clip.timelineInMs + Math.max(0, sourceMs - clip.sourceInMs));
      return;
    }
    const next = primaryClips.find((item) => item.sourceInMs >= sourceMs);
    if (next) {
      if (usesBoundedWindow && !previewWindowCovers(next.sourceInMs, previewWindowStartMs)) {
        video.pause();
        setIsPlaying(false);
        pendingSeekMs.current = next.timelineInMs;
        schedulePreviewWindow(next.sourceInMs);
        setPlayhead(next.timelineInMs);
        return;
      }
      if (usesBoundedWindow) {
        video.currentTime = sourceMsToPreviewTimeSec(next.sourceInMs, previewWindowStartMs);
      } else {
        video.currentTime = next.sourceInMs / 1000;
      }
      setPlayhead(next.timelineInMs);
    } else if (primaryClips.length > 0) {
      video.pause();
      setPlayhead(clipEnd(primaryClips.at(-1)!));
    }
  }

  syncFrame.current = syncPlayback;
  useEffect(() => () => cancelAnimationFrame(playbackFrame.current), []);

  function monitorPlayback(video: HTMLVideoElement) {
    cancelAnimationFrame(playbackFrame.current);
    const tick = () => {
      if (video.paused || video.ended) {
        setIsPlaying(false);
        return;
      }
      syncFrame.current(video);
      playbackFrame.current = requestAnimationFrame(tick);
    };
    playbackFrame.current = requestAnimationFrame(tick);
  }

  function applyCompositionSegment(timelineMs: number, playing: boolean) {
    const segment = resolveCompositionAt(clips, timelineMs);
    if (segment.kind === "video" || segment.kind === "audio") {
      const sourceSec = usesBoundedWindow
        ? sourceMsToPreviewTimeSec(segment.sourceMs, previewWindowStartMs)
        : segment.sourceMs / 1000;
      applySharedClock(sourceSec, playing && segment.kind === "video");
      if (segment.kind === "audio" && videoRef.current) {
        videoRef.current.muted = composition.audioMuted || volume <= 0;
        videoRef.current.volume = volume;
        if (playing && videoRef.current.paused) {
          void videoRef.current.play().catch(() => undefined);
        }
      }
      return segment;
    }
    videoRef.current?.pause();
    return segment;
  }

  function monitorCompositionClock(fromMs: number) {
    cancelAnimationFrame(playbackFrame.current);
    let last = performance.now();
    let cursor = fromMs;
    const tick = (now: number) => {
      const dt = Math.max(0, now - last);
      last = now;
      cursor = Math.min(duration, cursor + dt);
      setPlayhead(cursor);
      const segment = applyCompositionSegment(cursor, true);
      if (segment.kind === "empty" || cursor >= duration) {
        pausePlaybackClock();
        setPlayhead(Math.min(cursor, duration));
        return;
      }
      if (segment.kind === "video" && videoRef.current && !videoRef.current.paused) {
        syncFrame.current(videoRef.current);
      }
      playbackFrame.current = requestAnimationFrame(tick);
    };
    setIsPlaying(true);
    playbackFrame.current = requestAnimationFrame(tick);
  }

  function togglePlay() {
    const video = videoRef.current;
    if (recordingSourcePlayback) {
      if (!media) {
        setNote(probeIncomplete ? importBlockedMessage : "Preview is not ready yet.");
        return;
      }
      if (!video) {
        setNote(
          awaitingLoopbackPrep
            ? "Preparing compatible playback…"
            : "Preview is not ready yet.",
        );
        return;
      }
      if (video.paused || !isPlaying) {
        const startMs = playhead >= sourceReviewDuration ? 0 : playhead;
        if (playhead >= sourceReviewDuration) {
          setPlayhead(0);
        }
        if (usesBoundedWindow) {
          const plan = resolveBoundedSeekPlan({
            sourceMs: startMs,
            sourceDurationMs: sourceReviewDuration,
            windowStartMs: previewWindowStartMs,
            isPlaying: true,
          });
          if (plan.kind === "source_ended") {
            setPlayhead(plan.sourceMs);
            return;
          }
          if (plan.kind === "prepare_window") {
            pendingSeekMs.current = plan.sourceMs;
            pendingResumePlaying.current = true;
            setPlayhead(plan.sourceMs);
            setNote("Preparing preview before playback…");
            schedulePreviewWindow(plan.sourceMs);
            return;
          }
          video.currentTime = Math.max(0, plan.previewTimeSec);
        } else {
          video.currentTime = Math.max(0, startMs / 1000);
        }
        video.muted = composition.audioMuted || volume <= 0;
        video.volume = volume;
        void video
          .play()
          .then(() => {
            setIsPlaying(true);
            monitorPlayback(video);
          })
          .catch(() => {
            pausePlaybackClock();
            setNote("Video playback could not start. Check the source file or Prepare playback.");
          });
        return;
      }
      pausePlaybackClock();
      return;
    }
    if (!hasPlayableContent(clips)) {
      setNote(importBlockedMessage);
      return;
    }
    if (!video) {
      if (needsBoundedPreview && media) {
        const segment = resolveCompositionAt(clips, playhead);
        const sourceMs =
          segment.kind === "video" || segment.kind === "audio"
            ? segment.sourceMs
            : playhead;
        schedulePreviewWindow(sourceMs);
      }
      setNote(needsBoundedPreview ? "Preparing preview before playback…" : "Preview is not ready yet.");
      return;
    }
    if (video.paused || !isPlaying) {
      if (playhead >= duration) seek(0);
      const startAt = playhead >= duration ? 0 : playhead;
      video.muted = composition.audioMuted || volume <= 0;
      video.volume = volume;
      const segment = applyCompositionSegment(startAt, true);
      if (segment.kind === "video") {
        void video
          .play()
          .then(() => {
            setIsPlaying(true);
            monitorPlayback(video);
          })
          .catch(() => {
            pausePlaybackClock();
            setNote("Video playback could not start.");
          });
        return;
      }
      monitorCompositionClock(startAt);
      return;
    }
    pausePlaybackClock();
  }

  function toggleFullscreen() {
    const frame = videoRef.current?.closest(".preview-frame-h") as HTMLElement | null;
    if (!frame) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
      return;
    }
    void frame.requestFullscreen?.();
  }

  function startTimelineResize(event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = timelineHeight;
    const onMove = (moveEvent: PointerEvent) => {
      const next = Math.min(520, Math.max(240, startHeight + (startY - moveEvent.clientY)));
      setTimelineHeight(next);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typing =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT";
      if (event.code === "Space" && !typing) {
        event.preventDefault();
        togglePlay();
        return;
      }
      if (typing) {
        return;
      }
      if (event.key === "s" || event.key === "S") {
        event.preventDefault();
        if (selected) {
          void run({ op: "split", clipId: selected.clipId, atMs: Math.round(playhead) });
        }
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        if (selected) {
          void run({ op: "delete", clipId: selected.clipId });
        }
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        void run({ op: event.shiftKey ? "redo" : "undo" });
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function seek(ms: number, options?: { snap?: boolean }) {
    const shouldSnap = options?.snap ?? snapEnabled;
    const threshold = Math.max(40, Math.round(12000 / Math.max(100, timelineZoom)));
    if (recordingSourcePlayback && media) {
      const snapped = shouldSnap
        ? snapTimelineMs(ms, collectSnapPoints(clips, sourceReviewDuration), threshold)
        : ms;
      const next = Math.max(0, Math.min(sourceReviewDuration, snapped));
      setPlayhead(next);
      if (needsBoundedPreview) {
        pendingSeekMs.current = next;
        pendingResumePlaying.current = isPlaying;
        if (isPlaying) pausePlaybackClock();
        schedulePreviewWindow(next);
        return;
      }
      if (usesBoundedWindow) {
        const plan = resolveBoundedSeekPlan({
          sourceMs: next,
          sourceDurationMs: sourceReviewDuration,
          windowStartMs: previewWindowStartMs,
          isPlaying,
        });
        if (plan.kind === "source_ended") {
          pausePlaybackClock();
          return;
        }
        if (plan.kind === "prepare_window") {
          pendingSeekMs.current = plan.sourceMs;
          pendingResumePlaying.current = plan.resumePlaying;
          if (plan.resumePlaying) pausePlaybackClock();
          setNote("Preparing preview for that timestamp…");
          schedulePreviewWindow(plan.sourceMs);
          return;
        }
        applySharedClock(
          plan.previewTimeSec,
          plan.resumePlaying && !(videoRef.current?.paused ?? true),
        );
        return;
      }
      applySharedClock(next / 1000, isPlaying && !(videoRef.current?.paused ?? true));
      return;
    }
    const snapped = shouldSnap
      ? snapTimelineMs(ms, collectSnapPoints(clips, duration), threshold)
      : ms;
    const next = Math.max(0, Math.min(duration, snapped));
    setPlayhead(next);
    const segment = resolveCompositionAt(clips, next);
    if (segment.kind !== "video" && segment.kind !== "audio") {
      videoRef.current?.pause();
      return;
    }
    const sourceMs = segment.sourceMs;
    if (needsBoundedPreview || usesBoundedWindow) {
      if (!managedPath || (usesBoundedWindow && !previewWindowCovers(sourceMs, previewWindowStartMs, PREVIEW_WINDOW_MS))) {
        pendingSeekMs.current = next;
        schedulePreviewWindow(sourceMs);
        return;
      }
    }
    applyCompositionSegment(next, isPlaying && !(videoRef.current?.paused ?? true));
  }

  function clientXToTimelineMs(clientX: number): number {
    const root = timelineRef.current;
    if (!root || duration <= 0) return playhead;
    const rect = root.getBoundingClientRect();
    const meta = 140;
    const gap = 8;
    const laneLeft = rect.left + meta + gap;
    const laneWidth = Math.max(1, rect.width - meta - gap);
    const ratio = Math.max(0, Math.min(1, (clientX - laneLeft) / laneWidth));
    return Math.round(ratio * duration);
  }

  function startTimelineScrub(event: ReactPointerEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement | null;
    if (target?.closest(".track-meta, button, input, label, .track-icon, .clip-bar, .clip-trim-handle")) return;
    event.preventDefault();
    scrubbing.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    seek(clientXToTimelineMs(event.clientX), { snap: snapEnabled });
    const onMove = (moveEvent: PointerEvent) => {
      if (!scrubbing.current) return;
      seek(clientXToTimelineMs(moveEvent.clientX), { snap: false });
    };
    const onUp = (upEvent: PointerEvent) => {
      scrubbing.current = false;
      try {
        event.currentTarget.releasePointerCapture(upEvent.pointerId);
      } catch {
        /* already released */
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (snapEnabled) {
        seek(clientXToTimelineMs(upEvent.clientX), { snap: true });
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  if (!sequence) {
    return (
      <section className={studio ? "panel editor edit-clip-studio fidelity-board" : "panel editor"} data-testid="editor">
        {studio ? (
          <div className="fidelity-body">
            <div className="fidelity-main">
              <div className="fidelity-upper">
                <div className="fidelity-preview-stack">
                  <div className="edit-clip-previews">
                    <div className="edit-preview-pane horizontal">
                      <div className="preview-frame-h edit-preview-empty">
                        <p className="empty">Import a video to open the timeline.</p>
                      </div>
                    </div>
                    <div className="edit-preview-pane vertical">
                      <div className="preview-frame-v edit-preview-empty">
                        <p className="empty">9:16</p>
                      </div>
                    </div>
                  </div>
                </div>
                <aside className="ai-inspector" aria-label="AI Features">
                  <p className="section-label">AI Features</p>
                  <p className="empty">Import media to enable Tippy actions.</p>
                </aside>
              </div>
              <div className="fidelity-timeline-span">
                <p className="empty">Timeline opens after import.</p>
              </div>
            </div>
            <aside className="edit-utility-rail" aria-label="Contextual tools">
              {(["AI", "Captions", "Layouts"] as const).map((label) => (
                <button key={label} type="button" className="ghost" disabled title={label}>
                  {label.slice(0, 2)}
                </button>
              ))}
            </aside>
          </div>
        ) : (
          <>
            <p className="section-label">Editor</p>
            <p className="empty">Import a video to open the timeline.</p>
          </>
        )}
      </section>
    );
  }

  const stageClass = [
    "editor-stage",
    sequence.editor.crop === "center" ? "cropped" : "",
    punching ? "punched" : "",
  ]
    .filter(Boolean)
    .join(" ");
  // Live dual-preview always shares the same managed source as horizontal so both
  // panes show the same clock/source moment. Composed director exports stay optional.
  // Do not gate on `preview` URL — recovered /v/ paints via sourcePath while
  // originalPath is outside the data dir (preview stays "").
  const compositionMountsPlayer = compositionPaneMountsPlayer({
    clipReviewActive,
    hasSourcePlaybackMount,
    trackVisible:
      trackFlags.v1.visible || primaryClips.some((clip) => clip.track !== "v1"),
  });
  const realCaption =
    caption && !isPlaceholderCaption(caption.text) ? caption : null;
  const hasOverlayContent = (sequence.editor.overlayText.trim().length ?? 0) > 0;
  const recordingWebcamCrop = media?.webcamGeometry?.crop ?? "";
  const hasFacecamEvidence = Boolean(
    validStoredCrop(composition.facecam) ||
      validStoredCrop(recordingWebcamCrop) ||
      composition.cameraSource,
  );

  const toolbar = (
    <div className="editor-tools edit-clip-toolbar">
      <span data-testid="editor-clip-duration">
        {selected
          ? `${formatDuration(Math.max(0, playhead - (selected.timelineInMs)))} / ${formatDuration(Math.max(0, selected.sourceOutMs - selected.sourceInMs))}`
          : formatDuration(duration)}
      </span>
      <button type="button" className="ghost" onClick={togglePlay}>
        Play
      </button>
      <button
        type="button"
        className="ghost"
        data-testid="split-clip"
        onClick={() => {
          if (selected) {
            void run({ op: "split", clipId: selected.clipId, atMs: Math.round(playhead) });
          }
        }}
      >
        Split
      </button>
      <button
        type="button"
        className="ghost"
        data-testid="delete-clip"
        onClick={() => {
          if (selected) {
            void run({ op: "delete", clipId: selected.clipId });
          }
        }}
      >
        Delete
      </button>
      <button type="button" className="ghost" disabled={selected?.track !== "v1"}
        onClick={() => selected && void run({ op: "ripple_delete", clipId: selected.clipId })}>Ripple Delete</button>
      <button
        type="button"
        className="ghost"
        data-testid="undo-edit"
        onClick={() => void run({ op: "undo" })}
      >
        Undo
      </button>
      <button type="button" className="ghost" disabled={!sequence.editor.redo?.length}
        onClick={() => void run({ op: "redo" })}>Redo</button>
      <button
        type="button"
        className={sequence.editor.crop === "center" ? "ghost on" : "ghost"}
        data-testid="crop-toggle"
        onClick={() =>
          void run({ op: "set_crop", enabled: sequence.editor.crop !== "center" })
        }
      >
        Crop
      </button>
      <button
        type="button"
        className={sequence.editor.punchIn ? "ghost on" : "ghost"}
        data-testid="punch-toggle"
        onClick={() =>
          void run({
            op: "set_punch_in",
            enabled: !sequence.editor.punchIn,
            atMs: Math.round(playhead),
          })
        }
      >
        Punch-in
      </button>
      <button
        type="button"
        className={sequence.editor.transition === "cut" ? "ghost on" : "ghost"}
        data-testid="transition-cut"
        title="Timeline mark only — export uses composition fade in/out"
        onClick={() => void run({ op: "set_transition", kind: "cut" })}
      >
        Cut
      </button>
      <button
        type="button"
        className={sequence.editor.transition === "crossfade" ? "ghost on" : "ghost"}
        data-testid="transition-crossfade"
        title="Timeline mark only — export uses composition fade in/out"
        onClick={() => void run({ op: "set_transition", kind: "crossfade" })}
      >
        Crossfade
      </button>
      <button
        type="button"
        className="primary"
        data-testid="save-version"
        onClick={() => void run({ op: "save_version" })}
      >
        Save Version
      </button>
    </div>
  );

  const canvasAspect: StudioAspect = normalizeStudioAspect(sequence.aspectRatio);
  const sourceStage = (
    <AdaptivePreview
      label="Source playback"
      mediaKey={preview || media?.thumbnailPath || media?.mediaId || "empty"}
      embedded={studio}
    >
      <div className={stageClass}>
        {media && playbackDeferred ? (
          <div className="edit-preview-vertical-idle" data-testid="editor-preview-deferred">
            {media.thumbnailPath ? (
              <img src={convertFileSrc(media.thumbnailPath)} alt="" />
            ) : null}
            <p className="empty" data-testid="editor-preview-status">
              {restartForbidden
                ? "This recording stays offline. Tippy will not reopen or process it."
                : failedImportJob
                  ? `Import failed${failedImportJob.error ? `: ${failedImportJob.error}` : ""}. Fix the error and try again — Tippy will not sit in an infinite queue.`
                  : probeIncomplete
                    ? importPreparing
                      ? `Importing… ${importStatusLabel}${importProgressPct > 0 ? ` ${importProgressPct}%` : ""}`
                      : IMPORT_PROBE_INCOMPLETE
                    : importPreparing
                      ? `Importing… ${importStatusLabel}${importProgressPct > 0 ? ` ${importProgressPct}%` : ""}`
                    : previewBlocked
                    ? `Preview paused by Tippy Guard or host resources. Navigation stays available. ${previewBlocked}`
                    : previewPreparing || previewBusy
                      ? `Preparing preview… ${previewProgressPct > 0 ? `${previewProgressPct}%` : ""}`.trim()
                      : failedPreviewJob
                        ? `Last preview request failed${failedPreviewJob.error ? `: ${failedPreviewJob.error}` : ""}. Retry when resources allow.`
                        : "Large recording stays offline until a Guard-admitted preview window is ready."}
            </p>
            {importPreparing && importProgressPct > 0 ? (
              <progress
                className="editor-preview-progress"
                max={100}
                value={importProgressPct}
                data-testid="editor-import-progress"
              />
            ) : null}
            {!importPreparing && (previewPreparing || previewBusy) && previewProgressPct > 0 ? (
              <progress
                className="editor-preview-progress"
                max={100}
                value={previewProgressPct}
                data-testid="editor-preview-progress"
              />
            ) : null}
            <div className="header-meta">
              {!stickyRestartForbidden && onRequestPreviewWindow && (previewBlocked || failedPreviewJob) ? (
                <button
                  type="button"
                  className="secondary"
                  data-testid="editor-request-preview-window"
                  onClick={() => {
                    const clip = primaryClips.find((item) => playhead < clipEnd(item)) ?? primaryClips[0];
                    const sourceMs = clip
                      ? clip.sourceInMs + Math.max(0, playhead - clip.timelineInMs)
                      : playhead;
                    void ensurePreviewWindow(sourceMs, { manual: true });
                  }}
                >
                  Retry preview
                </button>
              ) : null}
              {!proxyRestartForbidden && onRequestPlaybackProxy ? (
                <button
                  type="button"
                  className="ghost"
                  data-testid="editor-request-playback-proxy"
                  disabled={previewBusy || previewPreparing}
                  onClick={() => {
                    setPreviewBusy(true);
                    setNote("Requesting Guard-admitted full proxy (optional)…");
                    void onRequestPlaybackProxy(media.mediaId)
                      .catch((err: unknown) => {
                        const message = err instanceof Error ? err.message : String(err);
                        setPreviewBlocked(message);
                        setNote(message);
                      })
                      .finally(() => setPreviewBusy(false));
                  }}
                >
                  Prepare full proxy (optional)
                </button>
              ) : null}
              {stickyRestartForbidden ? (
                <p className="notice" data-testid="editor-restart-forbidden">
                  Retry and proxy stays disabled for this oversized recording.
                </p>
              ) : null}
            </div>
          </div>
        ) : media && hasSourcePlaybackMount && (trackFlags.v1.visible || primaryClips.some((c) => c.track !== "v1")) ? (
          <>
            <CompatibleVideo
              sourcePath={previewSourcePath}
              previewOrigin={previewOrigin}
              dataDir={dataDir}
              ref={videoRef}
              className="editor-video"
              data-testid="editor-preview"
              src={preview}
              poster={media.thumbnailPath ? convertFileSrc(media.thumbnailPath) : undefined}
              preload="metadata"
              playsInline
              deferRepair={needsBoundedPreview || directAsset || usesBoundedWindow}
              onPlaybackVerified={handleSourcePlaybackVerified}
              onLoadedMetadata={() => seek(playhead)}
              onPlay={(event) => {
                setIsPlaying(true);
                monitorPlayback(event.currentTarget);
              }}
              onPause={() => {
                cancelAnimationFrame(playbackFrame.current);
                setIsPlaying(false);
              }}
              onEnded={() => {
                if (recordingSourcePlayback && usesBoundedWindow) {
                  handleBoundedElementEnded();
                  return;
                }
                pausePlaybackClock();
              }}
              onSeeked={(event) => {
                syncPlayback(event.currentTarget);
              }}
              onClick={togglePlay}
              onError={() => {
                if (directAsset) setFailedDirect(media.mediaId);
                else setPlaybackElementFailed(true);
              }}
            />
          </>
        ) : media && hasSourcePlaybackMount && !trackFlags.v1.visible && primaryClips.length === 0 ? (
          <p className="empty" data-testid="editor-track-hidden">Gameplay track hidden</p>
        ) : media ? (
          <p className="empty" data-testid="editor-preview-unavailable">
            The recording preview is not available yet.
          </p>
        ) : (
          <p className="empty">Import a video to preview the recording.</p>
        )}
        {showCaption ? (
          <p className="editor-caption">
            {captionFrame?.activeWord
              ? captionPreviewTokens(captionFrame).map((token, index) =>
                  token.text === "\n" ? (
                    <br key={index} />
                  ) : token.active ? (
                    <span key={index} className="editor-caption-active">{token.text}</span>
                  ) : (
                    <span key={index}>{token.text}</span>
                  ),
                )
              : caption?.text}
          </p>
        ) : null}
        {showOverlay ? (
          <p className="editor-overlay">{sequence.editor.overlayText}</p>
        ) : null}
      </div>
    </AdaptivePreview>
  );

  if (studio) {
    const durationLabel =
      clipReviewActive && selected
        ? `${formatDuration(Math.max(0, playhead - selected.timelineInMs))} / ${formatDuration(Math.max(0, selected.sourceOutMs - selected.sourceInMs))}`
        : `${formatDuration(playhead)} / ${formatDuration(sourceReviewDuration)}`;
    const v1RecordingReview = recordingSourcePlayback;
    const trimDurationMs = Math.max(0, trimEnd - trimStart);
    return (
      <section className="panel editor edit-clip-studio fidelity-board" data-testid="editor">
        <div className="fidelity-body">
          <div className="fidelity-main">
            <div className="fidelity-upper">
              <div className="fidelity-preview-stack">
                <div
                  className={
                    clipReviewActive
                      ? "edit-clip-previews"
                      : "edit-clip-previews recording-review-single"
                  }
                  data-canvas-aspect={clipReviewActive ? canvasAspect : "16:9"}
                  data-testid={clipReviewActive ? "clip-composition-previews" : "recording-source-preview"}
                  style={{
                    ["--studio-canvas-aspect" as string]: (clipReviewActive ? canvasAspect : "16:9").replace(
                      ":",
                      " / ",
                    ),
                  }}
                >
                  <div
                    className={`edit-preview-pane horizontal${
                      clipReviewActive && canvasAspect === "16:9" ? " is-canvas" : ""
                    }`}
                  >
                    <div className={`preview-frame-h${sequence.editor.crop === "center" ? " crop-active" : ""}`}>
                      {sourceStage}
                      {clipReviewActive && sequence.editor.crop === "center" ? (
                        <>
                          <div className="crop-box facecam" aria-hidden="true"><span>Facecam</span></div>
                          <div className="crop-box gameplay" aria-hidden="true"><span>Gameplay</span></div>
                        </>
                      ) : null}
                    </div>
                  </div>
                  {clipReviewActive ? (
                  <div className={`edit-preview-pane vertical${canvasAspect === "9:16" ? " is-canvas" : ""}`}>
                    <div
                      className="preview-frame-v"
                      data-testid="clip-composition-preview"
                      data-layout={exportSpec.layout}
                    >
                      {clipReviewActive && compositionPreview.kind === "error" ? (
                        <div className="edit-preview-vertical-idle" data-testid="editor-vertical-composition-error">
                          <p className="empty">{compositionPreview.message}</p>
                        </div>
                      ) : compositionMountsPlayer && media ? (
                        <CompositionCanvas
                          sourceRef={videoRef}
                          spec={exportSpec}
                        />
                      ) : (
                        <div className="edit-preview-vertical-idle" data-testid="editor-vertical-composition-error">
                          <p className="empty">
                            {trackFlags.v1.visible
                              ? COMPOSITION_PREVIEW_UNAVAILABLE
                              : "Gameplay track hidden"}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                  ) : (
                    <p className="recording-review-hint empty" data-testid="recording-review-hint">
                      Create a manual clip to open composition review.
                    </p>
                  )}
                </div>
                <p className="pill playback-readiness-pill" data-testid="recording-playback-readiness">
                  {playbackReadinessLabel}
                </p>
                <div className="preview-controls-bar">
                  {!v1RecordingReview ? (
                    <>
                      <button
                        type="button"
                        className={sequence.editor.crop === "center" ? "ghost on" : "ghost"}
                        data-testid="crop-toggle"
                        title="Non-destructive composition crop guides (separate from preview fit)"
                        onClick={() => void run({ op: "set_crop", enabled: sequence.editor.crop !== "center" })}
                      >
                        + Add Crop
                      </button>
                      <label className={`snap-toggle${snapEnabled ? " on" : ""}`} title="Snap playhead and edits to clip edges">
                        <input
                          type="checkbox"
                          checked={snapEnabled}
                          data-testid="snap-toggle"
                          onChange={(event) => setSnapEnabled(event.currentTarget.checked)}
                        />
                        Snap
                      </label>
                      <div className="aspect-presets" role="group" aria-label="Aspect ratio">
                        {STUDIO_ASPECTS.map((ratio) => (
                          <button
                            key={ratio}
                            type="button"
                            className={canvasAspect === ratio ? "ghost on" : "ghost"}
                            data-testid={`aspect-${ratio.replace(":", "-")}`}
                            aria-pressed={canvasAspect === ratio}
                            title={`Set composition canvas to ${ratio}`}
                            onClick={() => void run({ op: "set_aspect", kind: ratio })}
                          >
                            {ratio}
                          </button>
                        ))}
                      </div>
                    </>
                  ) : null}
                  <div className="playback-cluster">
                    <button
                      type="button"
                      className="ghost icon-button"
                      aria-label={isPlaying ? "Pause" : "Play"}
                      data-testid="studio-play-pause"
                      onClick={togglePlay}
                    >
                      {isPlaying ? "❚❚" : "▶"}
                    </button>
                    <span data-testid="editor-clip-duration">{durationLabel}</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(volume * 100)}
                      aria-label="Volume"
                      data-testid="studio-volume"
                      onChange={(event) => {
                        const next = event.currentTarget.valueAsNumber / 100;
                        setVolume(next);
                        if (videoRef.current) {
                          videoRef.current.volume = next;
                          videoRef.current.muted = composition.audioMuted || next <= 0;
                        }
                      }}
                      onMouseUp={(event) => {
                        if (!audio) return;
                        void run({
                          op: "set_volume",
                          clipId: audio.clipId,
                          volume: event.currentTarget.valueAsNumber / 100,
                        });
                      }}
                    />
                    <button type="button" className="ghost icon-button" aria-label="Fullscreen" onClick={toggleFullscreen}>
                      ⛶
                    </button>
                  </div>
                </div>
              </div>
              {!v1RecordingReview ? (
              <aside className="ai-inspector" aria-label="Inspector">
                {visibleStudioTool === "ai" ? (
                  <>
                    <p className="section-label">Clipping tools</p>
                    <p className="ai-inspector-lede">
                      Import, play, trim, and Find AI — advanced multitrack stays hidden for V1.
                    </p>
                    <div className="ai-feature-cards ai-feature-grid">
                      {SHOW_ADVANCED_EDITOR ? (
                        <>
                          <button
                            type="button"
                            className="ai-feature-card purple"
                            data-testid="auto-layout"
                            title="Cycle composition layouts for the vertical preview. Does not start AI analysis."
                            onClick={() => {
                              const nextLayout = nextStudioLayout(composition.layout);
                              const result = applySafeStudioLayout(
                                composition,
                                nextLayout,
                                hasFacecamEvidence,
                                recordingWebcamCrop,
                              );
                              setComposition(result.settings);
                              setNote(result.note);
                              if (canvasAspect !== "9:16") {
                                void run({ op: "set_aspect", kind: "9:16" });
                              }
                            }}
                          >
                            <strong>Auto Layout</strong>
                            <span>
                              {composition.layout === "blurred" || composition.layout === "full"
                                ? "Safe fitted layout — vertical follows composition"
                                : `Layout: ${composition.layout} — vertical updates live`}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="ai-feature-card blue"
                            data-testid="ripple-delete"
                            disabled={selected?.track !== "v1"}
                            title="Ripple-delete the selected gameplay clip"
                            onClick={() => selected && void run({ op: "ripple_delete", clipId: selected.clipId })}
                          >
                            <strong>Ripple Delete</strong>
                            <span>Remove the selected clip and close the gap.</span>
                          </button>
                          <button
                            type="button"
                            className="ai-feature-card teal"
                            data-testid="text-overlay"
                            title="Apply a text overlay on the timeline"
                            onClick={() => void run({ op: "set_overlay", text: overlayText || "Title", startMs: overlayStart, endMs: overlayEnd })}
                          >
                            <strong>Text Overlay</strong>
                            <span>Place on-screen text on the current range.</span>
                          </button>
                        </>
                      ) : null}
                      {canResumeCancelledAnalysis ? (
                        <button
                          type="button"
                          className="ai-feature-card more"
                          data-testid="resume-analysis"
                          disabled={resumeAnalysisBusy || importPreparing}
                          title="Resume cancelled long-form analysis from the saved checkpoint"
                          onClick={() => {
                            if (resumeAnalysisBusy || !onResumeAnalysis) return;
                            setResumeAnalysisBusy(true);
                            setNote(
                              formatCancelledResumeProgress(checkpointProgress),
                            );
                            void onResumeAnalysis()
                              .catch((err: unknown) => {
                                const message = err instanceof Error ? err.message : String(err);
                                setNote(formatFindAiGuardRefusal(message) ?? message);
                              })
                              .finally(() => setResumeAnalysisBusy(false));
                          }}
                        >
                          <strong>
                            {resumeAnalysisBusy
                              ? "Resuming…"
                              : formatResumeAnalysisLabel(checkpointProgress)}
                          </strong>
                          <span>{formatCancelledResumeProgress(checkpointProgress)}</span>
                        </button>
                      ) : onFindAiHighlights && project.moments.length === 0 ? (
                        <button
                          type="button"
                          className="ai-feature-card more"
                          data-testid="find-ai-highlights"
                          disabled={
                            findAiBusy ||
                            importPreparing ||
                            !sourceValidatedAllowsFindAi({
                              probeComplete: !probeIncomplete,
                              importPreparing,
                              analysisUnavailable:
                                playbackReadiness === "analysis_unavailable",
                            })
                          }
                          title="Optional — Tippy never starts AI analysis automatically; Scout is never the silent default"
                          onClick={() => {
                            if (findAiBusy) return;
                            setFindAiBusy(true);
                            setNote(
                              usesLongformFindAi
                                ? "Starting long-form windowed analysis when Guard allows…"
                                : "Starting Tippy VOD Intelligence when Guard allows…",
                            );
                            void onFindAiHighlights()
                              .catch((err: unknown) => {
                                const message = err instanceof Error ? err.message : String(err);
                                setNote(formatFindAiGuardRefusal(message) ?? message);
                              })
                              .finally(() => setFindAiBusy(false));
                          }}
                        >
                          <strong>
                            {findAiBusy
                              ? usesLongformFindAi
                                ? "Analyzing…"
                                : "Starting…"
                              : "Find AI Highlights"}
                          </strong>
                          <span>
                            {findAiBusy && longformProgressLabel
                              ? longformProgressLabel
                              : usesLongformFindAi
                                ? "Long recordings use sequential windows with checkpoint resume."
                                : "Canonical when ready — Scout is not the silent default."}
                          </span>
                        </button>
                      ) : null}
                      {SHOW_ADVANCED_EDITOR ? (
                        <>
                          <button
                            type="button"
                            className="ai-feature-card sky"
                            data-testid="auto-edit"
                            disabled
                            title="Not available in this Preview"
                          >
                            <strong>Auto Edit</strong>
                            <span>Not available in this Preview.</span>
                          </button>
                          <button
                            type="button"
                            className="ai-feature-card more"
                            data-testid="censor-tool"
                            disabled
                            title="Not available in this Preview"
                          >
                            <strong>Censor</strong>
                            <span>Not available in this Preview.</span>
                          </button>
                        </>
                      ) : null}
                      <button
                        type="button"
                        className="ai-feature-card purple"
                        data-testid="create-manual-clip"
                        disabled={!media?.probe || sourceDuration < 40 || trimEnd - trimStart < 40}
                        title="Save the current in/out range as a clip on the timeline"
                        onClick={saveManualClip}
                      >
                        <strong>Create Manual Clip</strong>
                        <span>Uses the source in/out range — not AI analysis.</span>
                      </button>
                    </div>
                  </>
                ) : null}
                {visibleStudioTool === "captions" ? (
                  <>
                    <p className="section-label">Captions</p>
                    <p className="ai-inspector-lede">Edit caption text and timing on this clip.</p>
                    <label className="studio-field">
                      Caption
                      <input value={captionText} onChange={(event) => setCaptionText(event.target.value)} />
                    </label>
                    <div className="studio-field-row">
                      <label className="studio-field">
                        Start ms
                        <input type="number" value={captionStart} onChange={(event) => setCaptionStart(event.currentTarget.valueAsNumber || 0)} />
                      </label>
                      <label className="studio-field">
                        End ms
                        <input type="number" value={captionEnd} onChange={(event) => setCaptionEnd(event.currentTarget.valueAsNumber || 0)} />
                      </label>
                    </div>
                    <button
                      type="button"
                      className="primary"
                      onClick={() => void run({ op: "set_caption", text: captionText, startMs: captionStart, endMs: captionEnd })}
                    >
                      Apply caption
                    </button>
                  </>
                ) : null}
                {visibleStudioTool === "layouts" ? (
                  <>
                    <p className="section-label">Director presets</p>
                    <p className="ai-inspector-lede">
                      Composition for the selected moment. Horizontal keeps the source; vertical follows the preset.
                      Webcam controls update the export composition spec sent to Director (not preview-only).
                    </p>
                    <div className="ai-feature-grid" role="group" aria-label="Director presets">
                      {DIRECTOR_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          className={composition.layout === preset.layout ? "ai-feature-card on" : "ai-feature-card"}
                          data-testid={`director-preset-${preset.id}`}
                          title={preset.note}
                          onClick={() => {
                            const applied = applySafeStudioLayout(
                              composition,
                              preset.layout,
                              hasFacecamEvidence,
                              recordingWebcamCrop,
                            );
                            setComposition(applied.settings);
                            setNote(applied.note);
                          }}
                        >
                          <strong>{preset.label}</strong>
                          <span>{preset.note}</span>
                        </button>
                      ))}
                    </div>
                    {engineIdentity && !engineIdentity.matches ? (
                      <p className="notice" data-testid="engine-sha-mismatch">
                        {engineIdentity.refuseMessage}
                      </p>
                    ) : null}
                    <div className="studio-field-row">
                      <button
                        type="button"
                        className="primary"
                        data-testid="generate-horizontal"
                        disabled={exporting || primaryClips.length === 0 || Boolean(engineIdentity && !engineIdentity.matches)}
                        onClick={() => void exportSequence("horizontal")}
                      >
                        Generate Horizontal Full
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        data-testid="generate-vertical"
                        disabled={exporting || primaryClips.length === 0 || Boolean(engineIdentity && !engineIdentity.matches)}
                        onClick={() => void exportSequence("vertical")}
                      >
                        Generate
                      </button>
                    </div>
                    {!hasFacecamEvidence && (composition.layout === "floating" || composition.layout === "balanced") ? (
                      <p className="notice" data-testid="webcam-missing-prompt">{WEBCAM_MISSING_PROMPT}</p>
                    ) : null}
                    <p className="section-label">Webcam localization</p>
                    <p className="ai-inspector-lede">
                      Prefer a full webcam region (YuNet / inset), not a face-only crop. Without stored or detected geometry, Generate stays on Gameplay Only or waits for a manual crop.
                    </p>
                    <button
                      type="button"
                      className="ghost"
                      disabled={checkingLayout || !geometry}
                      data-testid="find-webcam-region"
                      onClick={async () => {
                        setCheckingLayout(true);
                        setInsetSuggestion(null);
                        try {
                          const found = suggestCameraInset(await sampleSourceLayout(project.projectId));
                          setInsetSuggestion(found);
                          setNote(
                            found
                              ? "Possible webcam region found. Confirm it is the full webcam box before applying."
                              : WEBCAM_MISSING_PROMPT,
                          );
                        } catch (error) {
                          setNote(String(error));
                        } finally {
                          setCheckingLayout(false);
                        }
                      }}
                    >
                      Find webcam region
                    </button>
                    {insetSuggestion ? (
                      <button
                        type="button"
                        className="ghost"
                        data-testid="apply-webcam-region"
                        onClick={() => {
                          setComposition((previous) => ({
                            ...previous,
                            facecam: insetSuggestion,
                            placementMode: "manual",
                          }));
                          persistWebcamGeometry(insetSuggestion, "detected");
                          setInsetSuggestion(null);
                          setNote("Webcam region saved on this recording. Preview and Generate share this crop.");
                        }}
                      >
                        Use webcam region ({insetSuggestion})
                      </button>
                    ) : null}
                    <p className="section-label">Webcam controls</p>
                    <label className="studio-field">
                      Placement
                      <select
                        aria-label="Webcam placement"
                        data-testid="webcam-placement"
                        value={composition.webcamPlacement}
                        onChange={(event) =>
                          setComposition({
                            ...composition,
                            placementMode: "manual",
                            webcamPlacement: event.target.value as AssemblyLayout["webcamPlacement"],
                          })
                        }
                      >
                        <option value="automatic">Automatic</option>
                        <option value="top">Top</option>
                        <option value="bottom">Bottom</option>
                      </select>
                    </label>
                    <label className="studio-field">
                      Webcam shape
                      <select
                        aria-label="Webcam shape"
                        data-testid="webcam-shape"
                        value={composition.cameraShape}
                        onChange={(event) =>
                          setComposition({
                            ...composition,
                            placementMode: "manual",
                            cameraShape: event.target.value as AssemblyLayout["cameraShape"],
                          })
                        }
                      >
                        <option value="rectangular">Rectangular</option>
                        <option value="circular">Circular</option>
                      </select>
                    </label>
                    {usesCamera ? (
                      <label className="studio-field">
                        Webcam crop (%)
                        <input
                          data-testid="webcam-crop-input"
                          value={composition.facecam}
                          placeholder="x,y,width,height"
                          onChange={(event) =>
                            setComposition({
                              ...composition,
                              placementMode: "manual",
                              facecam: event.target.value,
                            })
                          }
                          onBlur={(event) => persistWebcamGeometry(event.target.value, "manual")}
                        />
                      </label>
                    ) : null}
                    {(composition.layout !== "full" || usesCamera) ? (
                      <label className="studio-field">
                        Gameplay crop (%)
                        <input
                          data-testid="gameplay-crop-input"
                          value={composition.gameplay}
                          placeholder="x,y,width,height"
                          onChange={(event) =>
                            setComposition({
                              ...composition,
                              placementMode: "manual",
                              gameplay: event.target.value,
                            })
                          }
                        />
                      </label>
                    ) : null}
                    <div className="studio-field-row">
                      {([
                        ["cameraSize", "Webcam size", 15, 55],
                        ["cameraX", "Gameplay X", 0, 100],
                        ["cameraY", "Gameplay Y", 0, 100],
                      ] as const).map(([key, label, min, max]) => (
                        <label key={key} className="studio-field">
                          {label}
                          <input
                            aria-label={label}
                            type="range"
                            min={min}
                            max={max}
                            value={composition[key]}
                            onChange={(event) =>
                              setComposition({
                                ...composition,
                                placementMode: "manual",
                                [key]: event.currentTarget.valueAsNumber,
                              })
                            }
                          />
                        </label>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="ghost"
                      data-testid="reset-webcam-automatic"
                      onClick={() => {
                        setComposition((previous) => resetAssemblyToAutomatic(previous));
                        setNote("Webcam placement reset to automatic. Export uses Director defaults until you adjust again.");
                      }}
                    >
                      Reset to automatic
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      data-testid="map-moment-caption"
                      disabled={!selectedMoment}
                      onClick={() => {
                        if (!selectedMoment) return;
                        const mapped = captionFromMoment({
                          quote: selectedMoment.quote,
                          startMs: selectedMoment.startMs,
                          endMs: selectedMoment.endMs,
                        });
                        setCaptionText(mapped.text);
                        setCaptionStart(mapped.startMs);
                        setCaptionEnd(mapped.endMs);
                        setNote("Caption mapped from the selected moment. Apply under Captions when ready.");
                        selectStudioTool("captions");
                      }}
                    >
                      Map caption from moment
                    </button>
                    {SHOW_ADVANCED_EDITOR ? (
                      <button
                        type="button"
                        className="secondary"
                        disabled={exporting || primaryClips.length === 0 || (usesCamera && !composition.facecam.trim())}
                        onClick={() => void exportSequence("vertical", true)}
                      >
                        Compose vertical
                      </button>
                    ) : null}
                  </>
                ) : null}
              </aside>
              ) : null}
            </div>
            {SHOW_ADVANCED_EDITOR ? (
            <>
            <div
              className="timeline-resize-handle"
              role="separator"
              aria-orientation="horizontal"
              aria-label="Resize timeline"
              onPointerDown={startTimelineResize}
            />
            <div className="fidelity-timeline-span" style={{ minHeight: timelineHeight }}>
              <div className="editor-tools studio-timeline-tools">
                <button
                  type="button"
                  className="primary"
                  data-testid="split-clip"
                  disabled={!selected || Boolean(trackFlags[selected?.track ?? ""]?.locked)}
                  title={trackFlags[selected?.track ?? ""]?.locked ? "Track is locked" : undefined}
                  onClick={() => selected && void run({ op: "split", clipId: selected.clipId, atMs: Math.round(playhead) })}
                >
                  Split
                </button>
                <button
                  type="button"
                  className="primary"
                  data-testid="trim-clip"
                  disabled={!selected || sourceDuration < 40 || Boolean(trackFlags[selected?.track ?? ""]?.locked)}
                  title={
                    trackFlags[selected?.track ?? ""]?.locked
                      ? "Track is locked"
                      : "Trim the nearer edge of the selected clip to the playhead"
                  }
                  onClick={() => trimSelectedAtPlayhead()}
                >
                  Trim
                </button>
                <button
                  type="button"
                  className="ghost"
                  data-testid="delete-clip"
                  disabled={!selected || Boolean(trackFlags[selected?.track ?? ""]?.locked)}
                  title={trackFlags[selected?.track ?? ""]?.locked ? "Track is locked" : undefined}
                  onClick={() => selected && void run({ op: "delete", clipId: selected.clipId })}
                >
                  Delete
                </button>
                <button type="button" className="ghost" data-testid="undo-edit" onClick={() => void run({ op: "undo" })}>Undo</button>
                <button type="button" className="ghost" disabled={!sequence.editor.redo?.length}
                  onClick={() => void run({ op: "redo" })}>Redo</button>
                <label className="timeline-zoom-label">
                  Zoom
                  <input aria-label="Timeline zoom" type="range" min={100} max={400} step={25} value={timelineZoom}
                    onChange={(event) => setTimelineZoom(event.currentTarget.valueAsNumber)} />
                </label>
              </div>
              <div
                className="timeline-scroll"
                style={{ height: timelineHeight }}
                data-testid="timeline"
                onPointerDown={startTimelineScrub}
              >
                <div
                  ref={timelineRef}
                  className="timeline studio-synced-timeline"
                  style={{
                    minWidth: `${timelineZoom}%`,
                    ["--playhead-frac" as string]: duration ? playhead / duration : 0,
                    ["--track-meta-width" as string]: "140px",
                    ["--track-gap" as string]: "8px",
                  }}
                >
                  <div className="timeline-ruler-gutter" aria-hidden="true" />
                  <div className="timeline-ruler" aria-hidden="true" data-testid="timeline-ruler">
                    {timelineRulerMarks(duration, timelineZoom).map((ms) => (
                      <span
                        key={ms}
                        className="timeline-ruler-mark"
                        style={{ left: `${duration ? (ms / duration) * 100 : 0}%` }}
                      >
                        {formatDuration(ms)}
                      </span>
                    ))}
                  </div>
                  <div
                    className="playhead-line"
                    data-testid="timeline-playhead"
                    style={{
                      left: `calc(var(--track-meta-width) + var(--track-gap) + (100% - var(--track-meta-width) - var(--track-gap)) * var(--playhead-frac))`,
                    }}
                  />
                  {SHOW_ADVANCED_EDITOR ? (
                    <TrackLane
                      label="Text / Stickers"
                      tone="overlay"
                      clips={[]}
                      duration={duration}
                      selectedId=""
                      transition=""
                      caption={
                        hasOverlayContent && trackFlags.overlay.visible
                          ? {
                              startMs: sequence.editor.overlayStartMs,
                              endMs: sequence.editor.overlayEndMs,
                              text: sequence.editor.overlayText,
                            }
                          : null
                      }
                      visible={trackFlags.overlay.visible}
                      locked={trackFlags.overlay.locked}
                      emptyHint={hasOverlayContent ? undefined : "No text or stickers yet"}
                      onToggleVisible={() =>
                        setTrackFlags((prev) => ({
                          ...prev,
                          overlay: { ...prev.overlay, visible: !prev.overlay.visible },
                        }))
                      }
                      onToggleLocked={() =>
                        setTrackFlags((prev) => ({
                          ...prev,
                          overlay: { ...prev.overlay, locked: !prev.overlay.locked },
                        }))
                      }
                      onSelect={(_clipId, ms) => {
                        if (trackFlags.overlay.locked) {
                          setNote("Text / Stickers track is locked.");
                          return;
                        }
                        seek(ms);
                        selectStudioTool("captions");
                      }}
                    />
                  ) : null}
                  {TRACKS.filter((track) => track.id === "v1" || (track.id === "a1" && Boolean(media?.probe?.audioCodec))).map((track) => {
                    const flags = trackFlags[track.id] ?? { visible: true, locked: false };
                    return (
                      <TrackLane
                        key={track.id}
                        label={track.label}
                        tone={track.id === "v1" ? "video" : "audio"}
                        clips={flags.visible ? clips.filter((clip) => clip.track === track.id) : []}
                        duration={duration}
                        selectedId={selected?.clipId ?? ""}
                        transition={track.id === "v1" ? sequence.editor.transition : ""}
                        visible={flags.visible}
                        locked={flags.locked}
                        emptyHint={flags.visible ? undefined : `${track.label} hidden`}
                        onToggleVisible={() => {
                          setTrackFlags((prev) => ({
                            ...prev,
                            [track.id]: { ...flags, visible: !flags.visible },
                          }));
                          if (track.id === "a1") {
                            setComposition((previous) => ({
                              ...previous,
                              audioMuted: flags.visible,
                            }));
                            if (videoRef.current) {
                              videoRef.current.muted = flags.visible || volume <= 0;
                            }
                          }
                        }}
                        onToggleLocked={() =>
                          setTrackFlags((prev) => ({
                            ...prev,
                            [track.id]: { ...flags, locked: !flags.locked },
                          }))
                        }
                        onSelect={(clipId, ms) => {
                          if (flags.locked) {
                            setNote(`${track.label} track is locked.`);
                            seek(ms);
                            return;
                          }
                          setSelectedId(clipId);
                          seek(ms);
                        }}
                        thumbnailUrl={
                          track.id === "v1" && media?.thumbnailPath
                            ? convertFileSrc(media.thumbnailPath)
                            : undefined
                        }
                        onMove={
                          flags.locked
                            ? undefined
                            : (clipId, atMs) => {
                                setSelectedId(clipId);
                                void run({ op: "move", clipId, atMs });
                              }
                        }
                        onTrim={
                          flags.locked
                            ? undefined
                            : (clipId, startMs, endMs) => {
                                setSelectedId(clipId);
                                void run({ op: "trim", clipId, startMs, endMs });
                              }
                        }
                      />
                    );
                  })}
                  {SHOW_ADVANCED_EDITOR
                    ? ([["cameraSource", "Camera"], ["audioSource", "Independent audio"]] as const).map(([key, label]) => {
                        const layer = composition[key];
                        return layer ? (
                          <div className={`track tone-${key === "cameraSource" ? "video" : "audio"}`} key={key}>
                            <span className="track-meta">
                              <button type="button" className="ghost track-icon" aria-label="Visibility"
                                onClick={() => changeLayer(key, key === "cameraSource" ? { hidden: !layer.hidden } : { muted: !layer.muted })}>
                                {key === "cameraSource" ? (layer.hidden ? "◌" : "◉") : (layer.muted ? "◌" : "◉")}
                              </button>
                              <button type="button" className="ghost track-icon" disabled title="Lock is not available for imported layers yet" aria-label="Lock">▣</button>
                              {label}
                            </span>
                            <div className="track-lane layer-lane">
                              <span>{layer.path.split(/[\\/]/).pop()} · {layer.offsetMs} ms</span>
                            </div>
                          </div>
                        ) : null;
                      })
                    : null}
                  <TrackLane
                    label="Captions"
                    tone="captions"
                    clips={[]}
                    duration={duration}
                    selectedId=""
                    transition=""
                    caption={trackFlags.captions.visible ? realCaption : null}
                    visible={trackFlags.captions.visible}
                    locked={trackFlags.captions.locked}
                    emptyHint={realCaption ? undefined : "No captions yet"}
                    onToggleVisible={() =>
                      setTrackFlags((prev) => ({
                        ...prev,
                        captions: { ...prev.captions, visible: !prev.captions.visible },
                      }))
                    }
                    onToggleLocked={() =>
                      setTrackFlags((prev) => ({
                        ...prev,
                        captions: { ...prev.captions, locked: !prev.captions.locked },
                      }))
                    }
                    onSelect={(_clipId, ms) => {
                      if (trackFlags.captions.locked) {
                        setNote("Captions track is locked.");
                        seek(ms);
                        return;
                      }
                      seek(ms);
                      selectStudioTool("captions");
                    }}
                  />
                  {media && media.waveform.length > 0 ? <Waveform peaks={media.waveform} progress={playhead / duration} /> : null}
                </div>
              </div>
              {!v1RecordingReview ? (
                <div className="edit-clip-mascot" aria-hidden="true">
                  <TippyMascot mood={exporting ? "thinking" : "idle"} size="md" />
                </div>
              ) : null}
              {importPreparing ? (
                <p className="editor-note" data-testid="editor-import-status">
                  {importStatusLabel}
                  {importProgressPct > 0 ? ` ${importProgressPct}%` : ""}
                </p>
              ) : failedImportJob ? (
                <p className="editor-note is-error" data-testid="editor-import-error">
                  Import failed{failedImportJob.error ? `: ${failedImportJob.error}` : ""}.
                </p>
              ) : note ? (
                <EditorStatusNote
                  note={note}
                  revealPath={revealPath}
                  onOpenFolder={(path) => {
                    void revealLibraryAsset(path).catch((err: unknown) => {
                      setNote(String(err));
                    });
                  }}
                />
              ) : null}
              {SHOW_ADVANCED_EDITOR ? (
                <details className="editor-inspector fidelity-advanced">
                  <summary>Advanced edit controls</summary>
                  <div className="editor-tools studio-timeline-tools">
                    <label className="timeline-zoom-label">
                      Height
                      <input aria-label="Timeline height" type="range" min={140} max={480} value={timelineHeight}
                        onChange={(event) => setTimelineHeight(event.currentTarget.valueAsNumber)} />
                    </label>
                    <button type="button" className="secondary" disabled={exporting || primaryClips.length === 0}
                      onClick={() => void exportSequence("horizontal")}>Export horizontal</button>
                    <button type="button" className="secondary" disabled={exporting || primaryClips.length === 0 || (usesCamera && !composition.facecam.trim())}
                      onClick={() => void exportSequence("vertical")}>Export vertical</button>
                    <button type="button" className="ghost" disabled={exporting || primaryClips.length === 0 || (usesCamera && !composition.facecam.trim())}
                      onClick={() => void exportSequence("vertical", true)}>Compose vertical</button>
                  </div>
                  {toolbar}
                  <p className="editor-keys">Space play/pause · S split · Delete · Ctrl+Z undo</p>
                  <p className="editor-version" data-testid="editor-version">
                    {latest ? latest.label : "No saved version yet"}
                  </p>
                </details>
              ) : null}
            </div>
            </>
            ) : (
            <div className="recording-review-rail" data-testid="recording-review-rail">
              <div className="editor-tools">
                <label className="timeline-scrubber">
                  Scrub <output>{formatDuration(playhead)}</output>
                  <input
                    type="range"
                    min={0}
                    max={sourceReviewDuration}
                    step={1}
                    value={Math.round(playhead)}
                    data-testid="recording-review-scrubber"
                    aria-label="Recording scrubber"
                    onChange={(event) => seek(event.currentTarget.valueAsNumber, { snap: false })}
                  />
                </label>
              </div>
              {media ? (
                <div className="editor-filmstrip" data-testid="recording-review-filmstrip">
                  {(media.scenes.some((scene) => scene.thumbnailPath)
                    ? media.scenes.filter((scene) => scene.thumbnailPath)
                    : media.thumbnailPath ? [{ startMs: 0, thumbnailPath: media.thumbnailPath }] : []
                  ).map(({ startMs, thumbnailPath }) => (
                    <button
                      key={startMs}
                      type="button"
                      className="scene-card"
                      onClick={() => {
                        seek(startMs, { snap: false });
                        const clip = primaryClips.find(
                          (item) => startMs >= item.sourceInMs && startMs < item.sourceOutMs,
                        );
                        if (clip) {
                          setSelectedId(clip.clipId);
                        }
                      }}
                    >
                      <img src={convertFileSrc(thumbnailPath!)} alt="" />
                      <span>{timecode(startMs)}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              {media && sourceDuration >= 40 ? (
                <div className="editor-tools recording-review-trim" data-testid="recording-review-in-out">
                  <p className="recording-trim-duration" data-testid="recording-trim-duration">
                    Selected {formatDuration(trimDurationMs)}
                  </p>
                  <label>
                    In {timecode(trimStart)}
                    <input
                      type="range"
                      min={earliestStart}
                      max={Math.max(earliestStart, trimEnd - 40)}
                      step={1}
                      value={trimStart}
                      data-testid="recording-trim-in-range"
                      onChange={(event) => setTrimStart(event.currentTarget.valueAsNumber)}
                      onPointerUp={() => commitTrim(trimStart, trimEnd)}
                    />
                    <input
                      type="number"
                      min={earliestStart}
                      max={Math.max(earliestStart, trimEnd - 40)}
                      step={1}
                      value={trimStart}
                      data-testid="recording-trim-in-ms"
                      aria-label="Trim in milliseconds"
                      onChange={(event) => setTrimStart(event.currentTarget.valueAsNumber)}
                      onBlur={() => commitTrim(trimStart, trimEnd)}
                    />
                  </label>
                  <label>
                    Out {timecode(trimEnd)}
                    <input
                      type="range"
                      min={Math.min(sourceDuration, trimStart + 40)}
                      max={sourceDuration}
                      step={1}
                      value={trimEnd}
                      data-testid="recording-trim-out-range"
                      onChange={(event) => setTrimEnd(event.currentTarget.valueAsNumber)}
                      onPointerUp={() => commitTrim(trimStart, trimEnd)}
                    />
                    <input
                      type="number"
                      min={Math.min(sourceDuration, trimStart + 40)}
                      max={sourceDuration}
                      step={1}
                      value={trimEnd}
                      data-testid="recording-trim-out-ms"
                      aria-label="Trim out milliseconds"
                      onChange={(event) => setTrimEnd(event.currentTarget.valueAsNumber)}
                      onBlur={() => commitTrim(trimStart, trimEnd)}
                    />
                  </label>
                  <div className="recording-review-trim-actions">
                    <button type="button" className="ghost" onClick={() => commitTrim(sourceAtPlayhead, trimEnd)}>
                      Set In
                    </button>
                    <button type="button" className="ghost" onClick={() => commitTrim(trimStart, sourceAtPlayhead)}>
                      Set Out
                    </button>
                  </div>
                </div>
              ) : null}
              {importPreparing ? (
                <p className="editor-note" data-testid="editor-import-status">
                  {importStatusLabel}
                  {importProgressPct > 0 ? ` ${importProgressPct}%` : ""}
                </p>
              ) : failedImportJob ? (
                <p className="editor-note is-error" data-testid="editor-import-error">
                  Import failed{failedImportJob.error ? `: ${failedImportJob.error}` : ""}.
                </p>
              ) : note ? (
                <EditorStatusNote
                  note={note}
                  revealPath={revealPath}
                  onOpenFolder={(path) => {
                    void revealLibraryAsset(path).catch((err: unknown) => {
                      setNote(String(err));
                    });
                  }}
                />
              ) : null}
              <div className="recording-review-actions" data-testid="recording-review-actions">
                <button
                  type="button"
                  className="primary"
                  data-testid="create-manual-clip"
                  disabled={!media?.probe || sourceDuration < 40 || trimEnd - trimStart < 40}
                  onClick={saveManualClip}
                >
                  Create Manual Clip
                </button>
                {canResumeCancelledAnalysis ? (
                  <button
                    type="button"
                    className="secondary"
                    data-testid="resume-analysis"
                    disabled={resumeAnalysisBusy || importPreparing}
                    onClick={() => {
                      if (resumeAnalysisBusy || !onResumeAnalysis) return;
                      setResumeAnalysisBusy(true);
                      setNote(formatCancelledResumeProgress(checkpointProgress));
                      void onResumeAnalysis()
                        .catch((err: unknown) => {
                          const message = err instanceof Error ? err.message : String(err);
                          setNote(formatFindAiGuardRefusal(message) ?? message);
                        })
                        .finally(() => setResumeAnalysisBusy(false));
                    }}
                  >
                    {resumeAnalysisBusy
                      ? "Resuming…"
                      : formatResumeAnalysisLabel(checkpointProgress)}
                  </button>
                ) : onFindAiHighlights && project.moments.length === 0 ? (
                  <button
                    type="button"
                    className="secondary"
                    data-testid="find-ai-highlights"
                    disabled={
                      findAiBusy ||
                      importPreparing ||
                      !sourceValidatedAllowsFindAi({
                        probeComplete: !probeIncomplete,
                        importPreparing,
                        analysisUnavailable:
                          playbackReadiness === "analysis_unavailable",
                      })
                    }
                    onClick={() => {
                      if (findAiBusy) return;
                      setFindAiBusy(true);
                      setNote(
                        usesLongformFindAi
                          ? "Starting long-form windowed analysis when Guard allows…"
                          : "Starting Tippy VOD Intelligence when Guard allows…",
                      );
                      void onFindAiHighlights()
                        .catch((err: unknown) => {
                          const message = err instanceof Error ? err.message : String(err);
                          setNote(formatFindAiGuardRefusal(message) ?? message);
                        })
                        .finally(() => setFindAiBusy(false));
                    }}
                  >
                    {findAiBusy
                      ? longformProgressLabel || (usesLongformFindAi ? "Analyzing…" : "Starting…")
                      : "Find AI Highlights"}
                  </button>
                ) : null}
              </div>
            </div>
            )}
          </div>
          {!v1RecordingReview ? (
          <aside className="edit-utility-rail" aria-label="Contextual tools">
            {([
              { id: "ai", label: "AI" },
              { id: "captions", label: "Captions" },
              { id: "layouts", label: "Layouts" },
            ] as const)
              .filter((tool) => SHOW_ADVANCED_EDITOR || isV1StudioTool(tool.id))
              .map((tool) => (
              <button
                key={tool.id}
                type="button"
                className={visibleStudioTool === tool.id ? "ghost rail-tool on" : "ghost rail-tool"}
                title={tool.label}
                aria-pressed={visibleStudioTool === tool.id}
                onClick={() => selectStudioTool(tool.id)}
              >
                <span className="rail-glyph">{tool.label.slice(0, 2)}</span>
                <span>{tool.label}</span>
              </button>
            ))}
            <div className="rail-spacer" />
            <button
              type="button"
              className="ghost rail-tool"
              title="Save version"
              data-testid="save-version"
              onClick={() => void run({ op: "save_version" })}
            >
              <span className="rail-glyph">Sv</span>
              <span>Save</span>
            </button>
            <button
              type="button"
              className="ghost rail-tool"
              title="Export horizontal"
              disabled={exporting || primaryClips.length === 0}
              onClick={() => void exportSequence("horizontal")}
            >
              <span className="rail-glyph">Ex</span>
              <span>Export</span>
            </button>
          </aside>
          ) : null}
        </div>
      </section>
    );
  }

  return (
    <section className="panel editor" data-testid="editor">
      <div className="editor-head">
        <p className="section-label">Editor</p>
        <p className="editor-version" data-testid="editor-version">
          {latest ? latest.label : "No saved version yet"}
        </p>
      </div>
      {sourceStage}
      {toolbar}
      <p className="editor-keys">Space play/pause · S split · Delete · Ctrl+Z undo</p>
      <details className="editor-inspector"><summary>Caption timing, title and audio level</summary>
      <div className="editor-fields">
        <label>
          Caption
          <input
            data-testid="caption-text"
            value={captionText}
            onChange={(event) => setCaptionText(event.target.value)}
            onBlur={() =>
              void run({
                op: "set_caption",
                captionId: caption?.captionId ?? "",
                text: captionText,
                startMs: captionStart,
                endMs: captionEnd,
              })
            }
          />
        </label>
        <label>
          Start
          <input
            type="number"
            min={0}
            step={0.1}
            value={(captionStart / 1000).toFixed(1)}
            onChange={(event) => setCaptionStart(Math.round(Number(event.target.value) * 1000))}
            onBlur={() =>
              void run({
                op: "set_caption",
                captionId: caption?.captionId ?? "",
                text: captionText,
                startMs: captionStart,
                endMs: captionEnd,
              })
            }
          />
        </label>
        <label>
          End
          <input
            type="number"
            min={0}
            step={0.1}
            value={(captionEnd / 1000).toFixed(1)}
            onChange={(event) => setCaptionEnd(Math.round(Number(event.target.value) * 1000))}
            onBlur={() =>
              void run({
                op: "set_caption",
                captionId: caption?.captionId ?? "",
                text: captionText,
                startMs: captionStart,
                endMs: captionEnd,
              })
            }
          />
        </label>
        {SHOW_ADVANCED_EDITOR ? (
          <>
            <label>
              Text overlay
              <input
                data-testid="overlay-text"
                value={overlayText}
                onChange={(event) => setOverlayText(event.target.value)}
              />
            </label>
            <label>Overlay start (seconds)
              <input type="number" min={0} step={0.01} value={overlayStart / 1000}
                onChange={(event) => setOverlayStart(Math.round((event.currentTarget.valueAsNumber || 0) * 1000))} />
            </label>
            <label>Overlay end (seconds)
              <input type="number" min={0} step={0.01} value={overlayEnd / 1000}
                onChange={(event) => setOverlayEnd(Math.round((event.currentTarget.valueAsNumber || 0) * 1000))} />
            </label>
            <button type="button" className="ghost" disabled={overlayStart < 0 || overlayEnd <= overlayStart}
              onClick={() => void run({ op: "set_overlay", text: overlayText, startMs: overlayStart, endMs: overlayEnd })}>Apply text overlay</button>
          </>
        ) : null}
        <label>
          Audio volume
          <input
            data-testid="audio-volume"
            type="range"
            min={0}
            max={100}
            value={Math.round((audio?.volume ?? 1) * 100)}
            onChange={(event) => {
              const video = videoRef.current;
              if (video) {
                video.volume = Number(event.target.value) / 100;
              }
            }}
            onPointerUp={(event) => {
              if (!audio) {
                return;
              }
              void run({
                op: "set_volume",
                clipId: audio.clipId,
                volume: Number(event.currentTarget.value) / 100,
              });
            }}
          />
        </label>
      </div>
      </details>
      {note ? (
        <EditorStatusNote
          note={note}
          revealPath={revealPath}
          onOpenFolder={(path) => {
            void revealLibraryAsset(path).catch((err: unknown) => {
              setNote(String(err));
            });
          }}
        />
      ) : null}
      <div className="editor-tools">
        <label className="timeline-scrubber">
          Playhead <output>{timecode(playhead)}</output>
          <input type="range" min={0} max={duration} step={1} value={Math.round(playhead)}
            onChange={(event) => seek(event.currentTarget.valueAsNumber)} />
        </label>
      </div>
      {media && (
        <div className="editor-filmstrip">
          {(media.scenes.some((scene) => scene.thumbnailPath)
            ? media.scenes.filter((scene) => scene.thumbnailPath)
            : media.thumbnailPath ? [{ startMs: 0, thumbnailPath: media.thumbnailPath }] : []
          ).map(({ startMs, thumbnailPath }) => (
            <button key={startMs} type="button" className="scene-card" onClick={() => seek(startMs)}>
              <img src={convertFileSrc(thumbnailPath!)} alt="" />
              <span>{timecode(startMs)}</span>
            </button>
          ))}
        </div>
      )}
      {media && media.waveform.length > 0 && <Waveform peaks={media.waveform} progress={playhead / duration} />}
      {selected && sourceDuration >= 40 && (
        <div className="editor-tools">
          <label>Source in {timecode(trimStart)}
            <input type="range" min={earliestStart} max={Math.max(earliestStart, trimEnd - 40)} step={1}
              value={trimStart} onChange={(event) => setTrimStart(event.currentTarget.valueAsNumber)}
              onPointerUp={() => commitTrim(trimStart, trimEnd)} onBlur={() => commitTrim(trimStart, trimEnd)} />
          </label>
          <label>Source out {timecode(trimEnd)}
            <input type="range" min={Math.min(sourceDuration, trimStart + 40)} max={sourceDuration} step={1}
              value={trimEnd} onChange={(event) => setTrimEnd(event.currentTarget.valueAsNumber)}
              onPointerUp={() => commitTrim(trimStart, trimEnd)} onBlur={() => commitTrim(trimStart, trimEnd)} />
          </label>
          <button type="button" className="ghost" onClick={() => commitTrim(sourceAtPlayhead, trimEnd)}>Set In</button>
          <button type="button" className="ghost" onClick={() => commitTrim(trimStart, sourceAtPlayhead)}>Set Out</button>
          <button type="button" className="ghost" onClick={() => commitTrim(trimStart - 1000, trimEnd)}>Expand Start</button>
          <button type="button" className="ghost" onClick={() => commitTrim(trimStart, trimEnd + 1000)}>Expand End</button>
        </div>
      )}
      {SHOW_ADVANCED_EDITOR ? (
      <details className="editor-inspector">
        <summary>Camera and independent sources</summary>
      <fieldset className="editor-tools" aria-label="Independent sources">
        <button type="button" className="ghost" onClick={() => void chooseLayer("cameraSource")}>Choose camera file</button>
        <button type="button" className="ghost" onClick={() => void chooseLayer("audioSource")}>Choose audio file</button>
        {(["cameraSource", "audioSource"] as const).map((key) => {
          const layer = composition[key];
          if (!layer) return null;
          const label = key === "cameraSource" ? "Camera" : "Independent audio";
          return (
            <div key={key}>
              <p className="notice" title={layer.path}>{label}: {layer.path.split(/[\\/]/).pop()}</p>
              <label>{label} offset (ms)
                <input type="number" value={layer.offsetMs} onChange={(event) =>
                  changeLayer(key, { offsetMs: Math.round(event.currentTarget.valueAsNumber || 0) })} />
              </label>
              {key === "cameraSource" ? (
                <>
                  <label><input type="checkbox" checked={!layer.hidden} onChange={(event) =>
                    changeLayer(key, { hidden: !event.currentTarget.checked })} /> Show camera</label>
                  <label>Independent camera crop (%)
                    <input value={layer.crop ?? ""} placeholder="Optional x,y,width,height" onChange={(event) =>
                      changeLayer(key, { crop: event.currentTarget.value })} />
                  </label>
                </>
              ) : (
                <>
                  <label><input type="checkbox" checked={layer.muted ?? false} onChange={(event) =>
                    changeLayer(key, { muted: event.currentTarget.checked })} /> Mute independent audio</label>
                  {([
                    ["gain", "Independent volume (%)", 200, 100],
                    ["fadeInMs", "Independent fade in (ms)", 5000, 0],
                    ["fadeOutMs", "Independent fade out (ms)", 5000, 0],
                  ] as const).map(([field, title, max, fallback]) => (
                    <label key={field}>{title}<input type="number" min={0} max={max} value={layer[field] ?? fallback}
                      onChange={(event) => changeLayer(key, { [field]: Math.max(0, Math.min(max, event.currentTarget.valueAsNumber || 0)) })} /></label>
                  ))}
                </>
              )}
              <button type="button" className="ghost" onClick={() =>
                setComposition((previous) => ({ ...previous, [key]: undefined }))}>Remove {label.toLowerCase()}</button>
            </div>
          );
        })}
      </fieldset>
      </details>
      ) : null}
      {SHOW_ADVANCED_EDITOR ? (
      <details className="editor-inspector"><summary>Layout</summary>
      <fieldset className="editor-tools" aria-label="Vertical composition">
        <label>Layout
          <select disabled={Boolean(composition.cameraSource)} value={composition.layout} onChange={(event) =>
            setComposition({ ...composition, layout: event.target.value as AssemblyLayout["layout"] })}>
            <option value="full">Fit original frame</option>
            <option value="gaming">Gaming (30/70)</option>
            <option value="gameplay-heavy">Gameplay-heavy (20/80)</option>
            <option value="balanced">Balanced</option>
            <option value="floating">Floating webcam</option>
            <option value="gameplay">Gameplay only</option>
            <option value="blurred">Gameplay with blurred background</option>
          </select>
        </label>
        {independentCamera && <p className="notice">Independent camera uses floating placement.</p>}
        {usesCamera && <label>Webcam crop (%) <input value={composition.facecam}
          placeholder="x,y,width,height" onChange={(event) =>
            setComposition({ ...composition, facecam: event.target.value })} /></label>}
        {usesCamera && <button type="button" className="ghost" disabled={checkingLayout || !geometry} onClick={async () => {
          setCheckingLayout(true);
          setInsetSuggestion(null);
          try {
            const found = suggestCameraInset(await sampleSourceLayout(project.projectId));
            setInsetSuggestion(found);
            setNote(found ? "Studio found a possible inset. Confirm it contains your webcam before applying."
              : "Studio could not identify a stable inset. You can enter a crop or keep the full frame.");
          } catch (error) { setNote(String(error)); }
          finally { setCheckingLayout(false); }
        }}>Find possible inset</button>}
        {usesCamera && insetSuggestion && <button type="button" className="ghost" onClick={() => {
          setComposition(previous => ({ ...previous, facecam: insetSuggestion }));
          setInsetSuggestion(null);
          setNote("Inset crop applied. Check the composition preview before exporting.");
        }}>Use suggested inset ({insetSuggestion})</button>}
        {(composition.layout !== "full" || independentCamera) && <label>Gameplay crop (%) <input value={composition.gameplay}
          placeholder="Optional x,y,width,height" onChange={(event) =>
            setComposition({ ...composition, gameplay: event.target.value })} /></label>}
        {(independentCamera || composition.layout === "floating") && (
          ([
            ["cameraSize", "Camera size", 15, 55],
            ["cameraX", "Camera horizontal position", 0, 100],
            ["cameraY", "Camera vertical position", 0, 100],
          ] as const).map(([key, label, min, max]) => (
            <label key={key}>{label}
              <input aria-label={label} type="range" min={min} max={max} value={composition[key]}
                onChange={(event) => setComposition({ ...composition, [key]: event.target.valueAsNumber })} />
            </label>
          ))
        )}
        <button type="button" className="ghost" disabled={checkingLayout || !geometry || (usesCamera && !composition.facecam.trim())} onClick={async () => {
          if (!geometry) return;
          setCheckingLayout(true);
          try {
            const border = usesCamera ? cameraBorderSignature(await sampleSourceLayout(project.projectId), composition.facecam) : null;
            const next = saveCompositionProfile(profiles, geometry, { ...composition, cameraSource: undefined, audioSource: undefined }, border ?? undefined);
            localStorage.setItem(PROFILE_KEY, JSON.stringify(next));
            setProfiles(next);
            setNote(usesCamera && !border ? "Saved the crop for manual review. The recording has no consistent camera border." : "Creator layout saved.");
          } catch (error) { setNote(String(error)); }
          finally { setCheckingLayout(false); }
        }}>Save creator layout</button>
        <button type="button" className="ghost" disabled={!savedProfile || checkingLayout} onClick={async () => {
          if (!savedProfile) return;
          setCheckingLayout(true);
          try {
            const settings = savedProfile.settings;
            if (["gaming", "gameplay-heavy", "balanced", "floating"].includes(settings.layout)) {
              const border = savedProfile.cameraBorder && cameraBorderSignature(await sampleSourceLayout(project.projectId), settings.facecam);
              if (!savedProfile.cameraBorder || !matchesCameraBorder(savedProfile.cameraBorder, border ?? null)) {
                setComposition(previous => ({ ...previous, layout: "blurred", facecam: "", gameplay: "" }));
                setNote("Camera placement could not be confirmed. Studio kept the full frame. Set the crop manually to use a webcam layout.");
                return;
              }
            }
            setComposition(previous => ({ ...DEFAULT_COMPOSITION, ...settings, cameraSource: previous.cameraSource, audioSource: previous.audioSource }));
            setNote("Saved layout applied.");
          } catch (error) { setNote(String(error)); }
          finally { setCheckingLayout(false); }
        }}>Use saved layout</button>
        {geometry && profiles.length > 0 && !savedProfile && <p className="notice">No saved crop matches {geometry}. Preview the full frame or set a new crop.</p>}
        {legacyProfile && !savedProfile && <button type="button" className="ghost" onClick={() => {
          setComposition({ ...DEFAULT_COMPOSITION, ...legacyProfile });
          setNote("Confirm the crop in the composition preview before saving it for this source.");
        }}>Load previous layout for review</button>}
        <button type="button" className="ghost" onClick={() =>
          setComposition({ ...composition, layout: "blurred", facecam: "", gameplay: "" })}>Use safe full-frame layout</button>
      </fieldset>
      </details>
      ) : null}
      <details className="editor-inspector"><summary>Captions and audio</summary>
      <fieldset className="editor-tools" aria-label="Director captions and audio">
        <label>Caption font
          <select aria-label="Caption font" value={composition.captionFont} onChange={(event) =>
            setComposition({ ...composition, captionFont: event.target.value })}>
            <option>Arial</option><option>Segoe UI</option><option>Verdana</option>
          </select>
        </label>
        <label>Caption color <input type="color" value={composition.captionColor} onChange={(event) =>
          setComposition({ ...composition, captionColor: event.target.value })} /></label>
        <label>Caption position
          <select aria-label="Caption position" value={composition.captionPosition} onChange={(event) =>
            setComposition({ ...composition, captionPosition: event.target.value as AssemblyLayout["captionPosition"] })}>
            <option value="bottom">Bottom safe zone</option><option value="top">Top safe zone</option>
          </select>
        </label>
        {([
          ["captionOutline", "Caption outline", 0, 8],
          ["captionShadow", "Caption shadow", 0, 8],
        ] as const).map(([key, label, min, max]) => (
          <label key={key}>{label}<input aria-label={label} type="range" min={min} max={max} value={composition[key]}
            onChange={(event) => setComposition({ ...composition, [key]: event.target.valueAsNumber })} /></label>
        ))}
        {media?.probe?.audioCodec && (
          <>
            <label>Source audio track (zero-based)
              <input aria-label="Source audio track" type="number" min={0} value={composition.audioTrack}
                onChange={(event) => setComposition({ ...composition, audioTrack: Math.max(0, Math.floor(event.target.valueAsNumber || 0)) })} />
            </label>
            <label><input type="checkbox" checked={composition.audioMuted} onChange={(event) =>
              setComposition({ ...composition, audioMuted: event.target.checked })} /> Mute export</label>
            {([
              ["audioGain", "Director volume (%)", 0, 200],
              ["fadeInMs", "Fade in (ms)", 0, 5000],
              ["fadeOutMs", "Fade out (ms)", 0, 5000],
            ] as const).map(([key, label, min, max]) => (
              <label key={key}>{label}<input aria-label={label} type="number" min={min} max={max} value={composition[key]}
                onChange={(event) => setComposition({ ...composition, [key]: Math.max(min, Math.min(max, event.target.valueAsNumber || 0)) })} /></label>
            ))}
          </>
        )}
      </fieldset>
      </details>
      <div className="editor-tools">
        <button type="button" className="secondary" disabled={exporting || primaryClips.length === 0}
          onClick={() => void exportSequence("horizontal")}>Export edited horizontal</button>
        <button type="button" className="secondary" disabled={exporting || primaryClips.length === 0 || (usesCamera && !composition.facecam.trim())}
          onClick={() => void exportSequence("vertical")}>Export edited vertical</button>
        <button type="button" className="ghost" disabled={exporting || primaryClips.length === 0 || (usesCamera && !composition.facecam.trim())}
          onClick={() => void exportSequence("vertical", true)}>Render composition preview</button>
        {exporting && (
          <>
            <span role="status">Director is rendering…</span>
            <button type="button" className="ghost" onClick={() =>
              void cancelDirectorRender(project.projectId).catch(error => setNote(String(error)))}>Cancel render</button>
          </>
        )}
      </div>
      {sequence.previewPath && previewOrigin && (
        <LazyMediaDetails summary="Play last composition preview">
          <AdaptivePreview label="Edited composition preview" mediaKey={sequence.previewPath}>
            <CompatibleVideo key={sequence.previewPath} sourcePath={sequence.previewPath} controls preload="none" src={`${previewOrigin}/v/${encodeURIComponent(sequence.previewPath)}`} />
          </AdaptivePreview>
        </LazyMediaDetails>
      )}
      {rendered && previewOrigin && (
        <LazyMediaDetails summary="Play last rendered edit">
          <AdaptivePreview label="Exported video" mediaKey={rendered.exportId}>
            <CompatibleVideo key={rendered.path} sourcePath={rendered.path} controls preload="none" src={`${previewOrigin}/v/${encodeURIComponent(rendered.path)}`} />
          </AdaptivePreview>
        </LazyMediaDetails>
      )}
      <div className="editor-tools preview-toolbar">
        <strong>Timeline</strong>
        <label>Height <input aria-label="Timeline height" type="range" min={160} max={640} value={timelineHeight}
          onChange={event => setTimelineHeight(event.currentTarget.valueAsNumber)} /></label>
        <label>Zoom <input aria-label="Timeline zoom" type="range" min={100} max={400} step={25} value={timelineZoom}
          onChange={event => setTimelineZoom(event.currentTarget.valueAsNumber)} /></label>
      </div>
      <div className="timeline-scroll" style={{ height: timelineHeight }}>
      <div className="timeline" data-testid="timeline" style={{ minWidth: timelineZoom + "%" }}>
        {TRACKS.filter(track => track.id === "v1" || (track.id === "a1" && Boolean(media?.probe?.audioCodec))).map((track) => (
          <TrackLane
            key={track.id}
            label={track.label}
            clips={clips.filter((clip) => clip.track === track.id)}
            duration={duration}
            selectedId={selected?.clipId ?? ""}
            transition={track.id === "v1" ? sequence.editor.transition : ""}
            onSelect={(clipId, ms) => {
              setSelectedId(clipId);
              seek(ms);
            }}
          />
        ))}
        {SHOW_ADVANCED_EDITOR
          ? ([["cameraSource", "Camera"], ["audioSource", "Independent audio"]] as const).map(([key, label]) => {
              const layer = composition[key];
              return layer && (
                <div className="track" key={key}>
                  <span>{label}</span>
                  <div className="track-lane layer-lane">
                    <span>{layer.path.split(/[\\/]/).pop()} · {layer.offsetMs} ms</span>
                    <button type="button" className="ghost" aria-pressed={key === "cameraSource" ? Boolean(layer.hidden) : Boolean(layer.muted)}
                      onClick={() => changeLayer(key, key === "cameraSource" ? { hidden: !layer.hidden } : { muted: !layer.muted })}>
                      {key === "cameraSource" ? (layer.hidden ? "Show" : "Hide") : (layer.muted ? "Unmute" : "Mute")}
                    </button>
                  </div>
                </div>
              );
            })
          : null}
        {SHOW_ADVANCED_EDITOR && sequence.editor.overlayText ? (
          <TrackLane
            label="Text overlay" clips={[]} duration={duration} selectedId="" transition=""
            caption={{ startMs: sequence.editor.overlayStartMs, endMs: sequence.editor.overlayEndMs, text: sequence.editor.overlayText }}
            onSelect={(_clipId, ms) => seek(ms)} />
        ) : null}
        <TrackLane
          label="Captions"
          clips={[]}
          duration={duration}
          selectedId=""
          transition=""
          caption={caption}
          onSelect={(_clipId, ms) => seek(ms)}
        />
      </div>
      </div>
    </section>
  );
}

function timecode(ms: number): string {
  const total = Math.floor(ms);
  const seconds = Math.floor(total / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const clock = [hours, minutes, seconds % 60].map((part) => String(part).padStart(2, "0")).join(":");
  return clock + "." + String(total % 1000).padStart(3, "0");
}

function TrackLane({
  label,
  tone = "main",
  clips,
  duration,
  selectedId,
  transition,
  caption,
  visible = true,
  locked = false,
  emptyHint,
  thumbnailUrl,
  onToggleVisible,
  onToggleLocked,
  onSelect,
  onMove,
  onTrim,
}: {
  label: string;
  tone?: TrackTone;
  clips: EditorClip[];
  duration: number;
  selectedId: string;
  transition: string;
  caption?: { startMs: number; endMs: number; text: string } | null;
  visible?: boolean;
  locked?: boolean;
  emptyHint?: string;
  thumbnailUrl?: string;
  onToggleVisible?: () => void;
  onToggleLocked?: () => void;
  onSelect: (clipId: string, ms: number) => void;
  onMove?: (clipId: string, atMs: number) => void;
  onTrim?: (clipId: string, startMs: number, endMs: number) => void;
}) {
  const [draft, setDraft] = useState<{
    clipId: string;
    timelineInMs: number;
    sourceInMs: number;
    sourceOutMs: number;
  } | null>(null);
  function laneMs(lane: HTMLElement, clientX: number): number {
    const rect = lane.getBoundingClientRect();
    const ratio = (clientX - rect.left) / Math.max(1, rect.width);
    return Math.round(Math.max(0, Math.min(1, ratio)) * Math.max(1, duration));
  }
  function startClipGesture(
    event: ReactPointerEvent<HTMLElement>,
    clip: EditorClip,
    edge: "body" | "in" | "out",
  ) {
    if (locked) return;
    event.preventDefault();
    event.stopPropagation();
    const lane = event.currentTarget.closest(".track-lane");
    if (!(lane instanceof HTMLElement)) return;
    const origin = laneMs(lane, event.clientX);
    const start = {
      clipId: clip.clipId,
      timelineInMs: clip.timelineInMs,
      sourceInMs: clip.sourceInMs,
      sourceOutMs: clip.sourceOutMs,
    };
    let latest = start;
    setDraft(start);
    onSelect(clip.clipId, origin);
    const onPointerMove = (moveEvent: PointerEvent) => {
      const now = laneMs(lane, moveEvent.clientX);
      const delta = now - origin;
      if (edge === "body") {
        latest = { ...start, timelineInMs: Math.max(0, start.timelineInMs + delta) };
      } else if (edge === "in") {
        const sourceInMs = Math.min(start.sourceOutMs - 40, Math.max(0, start.sourceInMs + delta));
        latest = {
          ...start,
          sourceInMs,
          timelineInMs: start.timelineInMs + (sourceInMs - start.sourceInMs),
        };
      } else {
        latest = {
          ...start,
          sourceOutMs: Math.max(start.sourceInMs + 40, start.sourceOutMs + delta),
        };
      }
      setDraft(latest);
    };
    const onPointerUp = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      if (edge === "body") {
        onMove?.(latest.clipId, latest.timelineInMs);
      } else {
        onTrim?.(latest.clipId, latest.sourceInMs, latest.sourceOutMs);
      }
      setDraft(null);
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  }
  return (
    <div className={`track tone-${tone}${visible ? "" : " track-hidden"}${locked ? " track-locked" : ""}`}>
      <span className="track-meta">
        <button
          type="button"
          className={`ghost track-icon${visible ? " on" : ""}`}
          aria-label="Visibility"
          aria-pressed={visible}
          title={visible ? "Hide track" : "Show track"}
          data-testid={`track-visibility-${tone}`}
          onClick={(event) => {
            event.stopPropagation();
            onToggleVisible?.();
          }}
          disabled={!onToggleVisible}
        >
          {visible ? "◉" : "◌"}
        </button>
        <button
          type="button"
          className={`ghost track-icon${locked ? " on" : ""}`}
          aria-label="Lock"
          aria-pressed={locked}
          title={locked ? "Unlock track" : "Lock track"}
          data-testid={`track-lock-${tone}`}
          onClick={(event) => {
            event.stopPropagation();
            onToggleLocked?.();
          }}
          disabled={!onToggleLocked}
        >
          {locked ? "▣" : "□"}
        </button>
        {label}
      </span>
      <div
        className="track-lane"
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const ratio = (event.clientX - rect.left) / rect.width;
          onSelect("", Math.round(ratio * duration));
        }}
      >
        {emptyHint && clips.length === 0 && !caption ? (
          <span className="empty-track-hint">{emptyHint}</span>
        ) : null}
        {clips.map((clip) => {
          const live = draft?.clipId === clip.clipId ? draft : clip;
          const span = Math.max(40, live.sourceOutMs - live.sourceInMs);
          const left = duration ? (live.timelineInMs / duration) * 100 : 0;
          const width = duration ? (span / duration) * 100 : 0;
          return (
            <div
              key={clip.clipId}
              role="button"
              tabIndex={0}
              data-testid={`clip-bar-${clip.track}`}
              className={clip.clipId === selectedId ? `clip-bar tone-${tone} selected` : `clip-bar tone-${tone}`}
              style={{
                left: `${left}%`,
                width: `${width}%`,
                backgroundImage: thumbnailUrl ? `url(${thumbnailUrl})` : undefined,
              }}
              onPointerDown={(event) => startClipGesture(event, clip, "body")}
              onClick={(event) => {
                event.stopPropagation();
                const lane = event.currentTarget.parentElement?.getBoundingClientRect();
                const rect = lane ?? event.currentTarget.getBoundingClientRect();
                const ratio = (event.clientX - rect.left) / rect.width;
                onSelect(clip.clipId, Math.round(Math.max(0, Math.min(1, ratio)) * duration));
              }}
            >
              {onTrim && !locked ? (
                <>
                  <span
                    className="clip-trim-handle start"
                    data-testid="clip-trim-in"
                    onPointerDown={(event) => startClipGesture(event, clip, "in")}
                  />
                  <span
                    className="clip-trim-handle end"
                    data-testid="clip-trim-out"
                    onPointerDown={(event) => startClipGesture(event, clip, "out")}
                  />
                </>
              ) : null}
              <span className="clip-bar-label">
                {label === "Source audio" ? `${Math.round(clip.volume * 100)}%` : label}
              </span>
            </div>
          );
        })}
        {caption ? (
          <button
            type="button"
            className={`clip-bar caption-bar tone-${tone === "overlay" ? "overlay" : "captions"}`}
            style={{
              left: `${(caption.startMs / duration) * 100}%`,
              width: `${Math.max(((caption.endMs - caption.startMs) / duration) * 100, 2)}%`,
            }}
            onClick={(event) => {
              event.stopPropagation();
              onSelect("", caption.startMs);
            }}
          >
            {caption.text || "Caption"}
          </button>
        ) : null}
        {transition && clips.length > 1 ? (
          <em className="transition-mark">{transition === "crossfade" ? "Crossfade" : "Cut"}</em>
        ) : null}
      </div>
    </div>
  );
}

function EditorStatusNote({
  note,
  revealPath,
  onOpenFolder,
}: {
  note: string;
  revealPath: string | null;
  onOpenFolder: (path: string) => void;
}) {
  return (
    <p
      className={
        editorNoteTone(note) === "error"
          ? "editor-note is-error"
          : "editor-note"
      }
      data-testid="editor-status-note"
    >
      {note}
      {note === GENERATE_SAVED_NOTE && revealPath ? (
        <button
          type="button"
          className="ghost"
          data-testid="open-output-folder"
          onClick={() => onOpenFolder(revealPath)}
        >
          Open Folder
        </button>
      ) : null}
    </p>
  );
}

function clipEnd(clip: EditorClip): number {
  return clip.timelineInMs + Math.max(0, clip.sourceOutMs - clip.sourceInMs);
}

function isAudio(track: string): boolean {
  return track === "a1" || track === "a2";
}

function LazyMediaDetails({
  summary,
  children,
}: {
  summary: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{summary}</summary>
      {open ? children : null}
    </details>
  );
}
