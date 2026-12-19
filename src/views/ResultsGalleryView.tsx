import { convertFileSrc } from "@tauri-apps/api/core";
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";

import { ClipRangeControls, ClipRangeVideo } from "../components/ClipRangeVideo";
import { CompositionCanvas } from "../components/CompositionCanvas";
import { GalleryStillCapture } from "../components/GalleryStillCapture";
import { WebcamRegionPicker } from "../components/WebcamRegionPicker";
import {
  decideHighlight,
  exportScannerEncounter,
  revealLibraryAsset,
  saveHighlightBounds,
} from "../api";
import { captionPreviewTokens } from "../lib/captionPreview";
import { formatDuration } from "../lib/format";
import {
  previewAndRenderSpec,
  resolvePortraitLayout,
} from "../lib/generateComposition";
import {
  creatorEngineMismatchMessage,
  creatorSafeGalleryMessage,
} from "../lib/enginePin";
import { registeredGenerateOutputPath } from "../lib/generateOutputFolder";
import {
  GALLERY_THUMBNAIL_FAIL_LABEL,
  GALLERY_THUMBNAIL_PREP_LABEL,
  galleryCardAspectRatio,
  GALLERY_PREVIEW_RETRY_LIMIT,
  gallerySeekCandidatesSec,
  galleryStillNeedsCapture,
  galleryThumbnailCacheKey,
  readCachedGalleryStill,
  resolveGalleryThumbnail,
  writeCachedGalleryStill,
} from "../lib/galleryThumbnails";
import {
  GALLERY_ACTIVE_PLAYER_CAP,
  GALLERY_PAGE_SIZE,
  GALLERY_TRIM_STEP_MS,
  applyGalleryDecision,
  applyGalleryWebcamLayout,
  boundGalleryPreviewCache,
  countActiveGalleryPlayers,
  createGalleryPreviewCache,
  defaultCardEdit,
  galleryAssemblyLayout,
  galleryBatchExportIds,
  galleryCaptionFrame,
  galleryCaptureSourceAllowed,
  galleryCardsFromProject,
  galleryEditGeometry,
  galleryExportLayout,
  galleryNeedsWebcamSelection,
  galleryTrimWindow,
  libraryDecisionForGallery,
  sanitizeGalleryCardEdit,
  lookupGalleryPreviewWindow,
  nextUndecidedCard,
  paginateGalleryCards,
  persistGalleryEdit,
  pruneGalleryDecisions,
  readGalleryState,
  resolveGalleryPlayback,
  swipeDecisionFromDelta,
  undoGalleryDecision,
  visibleGalleryCards,
  writeGalleryState,
  type GalleryAspect,
  type GalleryCard,
  type GalleryCardEdit,
  type GalleryPersistedState,
  type GalleryQueue,
} from "../lib/resultsGallery";
import { DIRECTOR_PRESETS } from "../lib/studioLayout";
import type { AssemblyLayout, EngineIdentity, Project } from "../types";
import type { FloatingCameraControls } from "../lib/floatingWebcamInteraction";

const WEBCAM_SELECT_PROMPT =
  "This layout needs a webcam. Select the webcam on the preview.";

interface ResultsGalleryViewProps {
  project: Project;
  previewOrigin: string;
  dataDir?: string;
  engineIdentity?: EngineIdentity | null;
  onRequestPreviewWindow?: (
    mediaId: string,
    startMs?: number,
    prefetch?: boolean,
  ) => Promise<void>;
  onExportAssembly: (
    orientation: "horizontal" | "vertical",
    settings: AssemblyLayout,
    previewOnly?: boolean,
  ) => Promise<Project>;
}

function thumbnailSrc(path: string | null): string | null {
  if (!path) {
    return null;
  }
  if (path.startsWith("data:") || path.startsWith("blob:") || path.startsWith("asset:")) {
    return path;
  }
  return convertFileSrc(path);
}

export function ResultsGalleryView({
  project,
  previewOrigin,
  dataDir = "",
  engineIdentity = null,
  onRequestPreviewWindow,
  onExportAssembly,
}: ResultsGalleryViewProps) {
  const [state, setState] = useState<GalleryPersistedState>(() =>
    pruneGalleryDecisions(readGalleryState(project.projectId), project.moments),
  );
  const [page, setPage] = useState(0);
  const [activeMomentId, setActiveMomentId] = useState<string | null>(null);
  const [aspect, setAspect] = useState<GalleryAspect>("vertical");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [liveEdit, setLiveEdit] = useState<GalleryCardEdit | null>(null);
  const [undoEdits, setUndoEdits] = useState<GalleryCardEdit[]>([]);
  const [redoEdits, setRedoEdits] = useState<GalleryCardEdit[]>([]);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [previewRetry, setPreviewRetry] = useState(0);
  const [captureRetry, setCaptureRetry] = useState(0);
  const [windowRetry, setWindowRetry] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [stills, setStills] = useState<Record<string, string>>({});
  const [failedStills, setFailedStills] = useState<Record<string, boolean>>({});
  const [exportConfirmIds, setExportConfirmIds] = useState<string[] | null>(null);
  const cacheRef = useRef(createGalleryPreviewCache());
  const swipeStartX = useRef<number | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null) as MutableRefObject<HTMLVideoElement | null>;

  useEffect(() => {
    const stored = readGalleryState(project.projectId);
    const pruned = pruneGalleryDecisions(stored, project.moments);
    if (JSON.stringify(pruned.decisions) !== JSON.stringify(stored.decisions)) {
      writeGalleryState(project.projectId, pruned);
    }
    setState(pruned);
    setPage(0);
    setActiveMomentId(null);
    setSelectedIds([]);
    setEditingId(null);
    setLiveEdit(null);
    setExportConfirmIds(null);
  }, [project.moments, project.projectId]);

  const persist = (next: GalleryPersistedState) => {
    setState(next);
    writeGalleryState(project.projectId, next);
  };

  function pushLiveEdit(next: GalleryCardEdit) {
    setUndoEdits((current) => (liveEdit ? [...current, liveEdit] : current));
    setRedoEdits([]);
    setLiveEdit(next);
  }

  function applyWebcamControls(next: FloatingCameraControls) {
    const card = editingCard ?? activeCard;
    if (!card) {
      return;
    }
    const nextEdit = sanitizeGalleryCardEdit(
      {
        ...(liveEdit ?? card.edit),
        cameraSize: next.cameraSize,
        cameraX: next.cameraX,
        cameraY: next.cameraY,
        placementMode: "manual",
      },
      media,
    );
    setLiveEdit(nextEdit);
    setState((current) => {
      const persisted = persistGalleryEdit(
        current,
        card.momentId,
        nextEdit,
        media,
      );
      writeGalleryState(project.projectId, persisted);
      return persisted;
    });
  }

  const media = project.media[0] ?? null;
  const cards = useMemo(
    () => galleryCardsFromProject(project, state),
    [project, state],
  );
  const visible = useMemo(
    () => visibleGalleryCards(cards, state.queue),
    [cards, state.queue],
  );
  const pageCount = Math.max(1, Math.ceil(visible.length / GALLERY_PAGE_SIZE));
  const pageCards = paginateGalleryCards(visible, Math.min(page, pageCount - 1));
  const swipeCard =
    visible.find((card) => card.momentId === activeMomentId) ??
    nextUndecidedCard(visible, null) ??
    visible[0] ??
    null;
  const activeCard =
    (state.mode === "swipe" ? swipeCard : null) ??
    cards.find((card) => card.momentId === activeMomentId) ??
    null;
  const editingCard = cards.find((card) => card.momentId === editingId) ?? null;
  const previewEdit =
    liveEdit ??
    activeCard?.edit ??
    defaultCardEdit(
      project.moments[0] ?? {
        momentId: "",
        mediaId: media?.mediaId ?? "",
        startMs: 0,
        endMs: 0,
        usableMs: 0,
        category: "",
        quote: "",
        explanation: "",
        previewPath: null,
        scores: {
          hookStrength: 0,
          emotion: 0,
          clarity: 0,
          payoff: 0,
          pacing: 0,
          standaloneContext: 0,
        },
      },
      media,
    );
  const activeLayout = galleryAssemblyLayout(previewEdit, media, aspect);
  const exportSpec = previewAndRenderSpec(activeLayout);
  const canDragWebcam =
    Boolean(editingId) &&
    aspect === "vertical" &&
    activeLayout.layout === "floating" &&
    !galleryNeedsWebcamSelection(previewEdit, media);
  const previewStartMs = liveEdit?.startMs ?? activeCard?.startMs ?? 0;
  const previewEndMs = liveEdit?.endMs ?? activeCard?.endMs ?? 0;
  const cachedPreview = activeCard
    ? lookupGalleryPreviewWindow(cacheRef.current, previewStartMs, previewEndMs)
    : null;
  const playback =
    media && activeCard
      ? resolveGalleryPlayback({
          media,
          startMs: previewStartMs,
          endMs: previewEndMs,
          previewOrigin,
          dataDir,
          cachedPreviewPath: cachedPreview?.path,
          cachedPreviewWindowStartMs: cachedPreview?.windowStartMs,
        })
      : null;
  const captionFrame =
    activeCard && media
      ? galleryCaptionFrame({
          segments: project.transcript?.segments ?? [],
          startMs: previewStartMs,
          endMs: previewEndMs,
          timeMs: playheadMs,
          captionsEnabled: previewEdit.captionsEnabled,
        })
      : null;
  const needsWebcam =
    aspect === "vertical" && galleryNeedsWebcamSelection(previewEdit, media);
  const recommendedCards = cards.filter(
    (card) => card.queue === "recommended" && card.decision !== "passed",
  );
  const capturePool = [
    ...recommendedCards,
    ...pageCards.filter(
      (card) => !recommendedCards.some((item) => item.momentId === card.momentId),
    ),
  ];
  const captureCard = capturePool.find((card) => {
    const layout = galleryAssemblyLayout(card.edit, media, aspect);
    const key = galleryThumbnailCacheKey({
      projectId: project.projectId,
      momentId: card.momentId,
      aspect,
      startMs: card.startMs,
      endMs: card.endMs,
      layout: layout.layout,
      facecam: layout.facecam,
    });
    if (failedStills[key]) {
      return false;
    }
    return galleryStillNeedsCapture({
      aspect,
      cachedStill: stills[key] ?? readCachedGalleryStill(key),
      momentPreviewPath: card.thumbnailPath,
      mediaThumbnailPath: media?.thumbnailPath ?? null,
    });
  }) ?? null;
  const pendingWindowCard =
    recommendedCards.find((card) => {
      if (!media) {
        return false;
      }
      const cached = lookupGalleryPreviewWindow(
        cacheRef.current,
        card.startMs,
        card.endMs,
      );
      return resolveGalleryPlayback({
        media,
        startMs: card.startMs,
        endMs: card.endMs,
        previewOrigin,
        dataDir,
        cachedPreviewPath: cached?.path,
        cachedPreviewWindowStartMs: cached?.windowStartMs,
      }).needsPreviewWindow;
    }) ?? null;
  const captureCached = captureCard
    ? lookupGalleryPreviewWindow(
        cacheRef.current,
        captureCard.startMs,
        captureCard.endMs,
      )
    : null;
  const capturePlayback =
    media && captureCard
      ? resolveGalleryPlayback({
          media,
          startMs: captureCard.startMs,
          endMs: captureCard.endMs,
          previewOrigin,
          dataDir,
          cachedPreviewPath: captureCached?.path,
          cachedPreviewWindowStartMs: captureCached?.windowStartMs,
        })
      : null;
  const captureSeekSecs = capturePlayback
    ? gallerySeekCandidatesSec(
        capturePlayback.range.startSec,
        capturePlayback.range.endSec,
      )
    : [];

  const rememberStill = useCallback(
    (key: string, dataUrl: string) => {
      writeCachedGalleryStill(key, dataUrl);
      setStills((current) => ({ ...current, [key]: dataUrl }));
    },
    [],
  );
  const rememberStillForCapture = useCallback(
    (dataUrl: string) => {
      if (!captureCard) {
        return;
      }
      const layout = galleryAssemblyLayout(captureCard.edit, media, aspect);
      rememberStill(
        galleryThumbnailCacheKey({
          projectId: project.projectId,
          momentId: captureCard.momentId,
          aspect,
          startMs: captureCard.startMs,
          endMs: captureCard.endMs,
          layout: layout.layout,
          facecam: layout.facecam,
        }),
        dataUrl,
      );
    },
    [aspect, captureCard, media, project.projectId, rememberStill],
  );
  const markStillFailed = useCallback(
    (card: GalleryCard) => {
      const layout = galleryAssemblyLayout(card.edit, media, aspect);
      const key = galleryThumbnailCacheKey({
        projectId: project.projectId,
        momentId: card.momentId,
        aspect,
        startMs: card.startMs,
        endMs: card.endMs,
        layout: layout.layout,
        facecam: layout.facecam,
      });
      setFailedStills((current) =>
        current[key] ? current : { ...current, [key]: true },
      );
    },
    [aspect, media, project.projectId],
  );

  useEffect(() => {
    setPreviewRetry(0);
  }, [activeCard?.momentId]);
  useEffect(() => {
    setCaptureRetry(0);
  }, [captureCard?.momentId]);
  useEffect(() => {
    setWindowRetry(0);
  }, [pendingWindowCard?.momentId]);

  useEffect(() => {
    if (!activeCard || !media || !onRequestPreviewWindow || !playback?.needsPreviewWindow) {
      return;
    }
    if (previewRetry >= GALLERY_PREVIEW_RETRY_LIMIT) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void onRequestPreviewWindow(media.mediaId, activeCard.startMs)
        .catch((err: unknown) => {
          setNote(
            creatorSafeGalleryMessage(
              err instanceof Error ? err.message : String(err),
            ),
          );
        })
        .finally(() => {
          if (!cancelled) {
            setPreviewRetry((current) => current + 1);
          }
        });
    }, previewRetry === 0 ? 0 : 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    activeCard,
    media,
    onRequestPreviewWindow,
    playback?.needsPreviewWindow,
    previewRetry,
  ]);

  useEffect(() => {
    const captureNeedsWindow =
      Boolean(capturePlayback?.needsPreviewWindow) ||
      Boolean(
        capturePlayback?.sourcePath &&
          !galleryCaptureSourceAllowed(dataDir, capturePlayback.sourcePath),
      );
    if (!captureCard || !media || !onRequestPreviewWindow || !captureNeedsWindow) {
      return;
    }
    if (captureRetry >= GALLERY_PREVIEW_RETRY_LIMIT) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void onRequestPreviewWindow(
        media.mediaId,
        captureCard.startMs,
        true,
      )
        .catch(() => {
          // Capture stays in Preparing preview when a window cannot be admitted.
        })
        .finally(() => {
          if (!cancelled) {
            setCaptureRetry((current) => current + 1);
          }
        });
    }, captureRetry === 0 ? 0 : 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    captureCard,
    capturePlayback?.needsPreviewWindow,
    capturePlayback?.sourcePath,
    captureRetry,
    dataDir,
    media,
    onRequestPreviewWindow,
  ]);

  useEffect(() => {
    if (!pendingWindowCard || !media || !onRequestPreviewWindow) {
      return;
    }
    if (windowRetry >= GALLERY_PREVIEW_RETRY_LIMIT) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void onRequestPreviewWindow(
        media.mediaId,
        pendingWindowCard.startMs,
        true,
      )
        .catch(() => {
          // Recommended clips stay in Preparing preview until a window is admitted.
        })
        .finally(() => {
          if (!cancelled) {
            setWindowRetry((current) => current + 1);
          }
        });
    }, windowRetry === 0 ? 0 : 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    media,
    onRequestPreviewWindow,
    pendingWindowCard,
    windowRetry,
  ]);

  useEffect(() => {
    if (!captureCard) {
      return;
    }
    const captureNeedsWindow =
      Boolean(capturePlayback?.needsPreviewWindow) ||
      Boolean(
        capturePlayback?.sourcePath &&
          !galleryCaptureSourceAllowed(dataDir, capturePlayback.sourcePath),
      );
    if (!captureNeedsWindow || captureRetry < GALLERY_PREVIEW_RETRY_LIMIT) {
      return;
    }
    markStillFailed(captureCard);
  }, [
    captureCard,
    capturePlayback?.needsPreviewWindow,
    capturePlayback?.sourcePath,
    captureRetry,
    dataDir,
    markStillFailed,
  ]);

  useEffect(() => {
    if (!pendingWindowCard || windowRetry < GALLERY_PREVIEW_RETRY_LIMIT) {
      return;
    }
    markStillFailed(pendingWindowCard);
  }, [markStillFailed, pendingWindowCard, windowRetry]);

  useEffect(() => {
    if (!media?.previewPath || media.previewWindowStartMs == null) {
      return;
    }
    cacheRef.current = boundGalleryPreviewCache(
      cacheRef.current,
      media.previewWindowStartMs,
      media.previewPath,
    );
    for (const window of media.previewWindows ?? []) {
      cacheRef.current = boundGalleryPreviewCache(
        cacheRef.current,
        window.windowStartMs,
        window.path,
      );
    }
  }, [media?.previewPath, media?.previewWindowStartMs, media?.previewWindows]);

  useEffect(() => {
    if (state.mode === "swipe" && swipeCard && activeMomentId !== swipeCard.momentId) {
      setActiveMomentId(swipeCard.momentId);
    }
  }, [activeMomentId, state.mode, swipeCard]);

  async function persistDecision(momentId: string, decision: "approved" | "passed") {
    const next = applyGalleryDecision(state, momentId, decision);
    persist(next);
    const card = cards.find((item) => item.momentId === momentId);
    if (card?.libraryItemId) {
      try {
        await decideHighlight(
          card.libraryItemId,
          libraryDecisionForGallery(decision),
          null,
        );
      } catch {
        // Gallery localStorage remains the review record if the library item is absent.
      }
    }
    if (state.mode === "swipe") {
      const remaining = visibleGalleryCards(
        galleryCardsFromProject(project, next),
        next.queue,
      );
      setActiveMomentId(nextUndecidedCard(remaining, momentId)?.momentId ?? null);
    }
  }

  async function undoLast() {
    const last = state.undoStack.at(-1);
    const next = undoGalleryDecision(state);
    persist(next);
    const card = cards.find((item) => item.momentId === last?.momentId);
    if (card?.libraryItemId) {
      try {
        await decideHighlight(
          card.libraryItemId,
          libraryDecisionForGallery(next.decisions[card.momentId] ?? null),
          null,
        );
      } catch {
        // Keep local undo even if library sync is unavailable.
      }
    }
  }

  async function saveEdit(card: GalleryCard, edit: GalleryCard["edit"]) {
    persist(persistGalleryEdit(state, card.momentId, edit, media));
    if (card.libraryItemId) {
      try {
        await saveHighlightBounds(card.libraryItemId, {
          startSec: edit.startMs / 1000,
          endSec: edit.endMs / 1000,
        });
      } catch {
        // Local trim still applies to gallery preview.
      }
    }
    setEditingId(null);
    setLiveEdit(null);
    setUndoEdits([]);
    setRedoEdits([]);
  }

  async function exportCards(momentIds: string[], orientation: GalleryAspect) {
    if (momentIds.length === 0) {
      setNote("Select or approve a clip before export.");
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      for (const momentId of momentIds) {
        const card = cards.find((item) => item.momentId === momentId);
        if (!card) {
          continue;
        }
        const edit =
          liveEdit && card.momentId === editingId ? liveEdit : card.edit;
        const layout = galleryAssemblyLayout(edit, media, orientation);
        if (
          orientation === "vertical" &&
          galleryNeedsWebcamSelection(edit, media)
        ) {
          setNote(WEBCAM_SELECT_PROMPT);
          return;
        }
        if (card.libraryItemId) {
          await exportScannerEncounter({
            itemId: card.libraryItemId,
            orientation: orientation === "horizontal" ? "horizontal" : "vertical",
            layout: galleryExportLayout(
              layout.layout,
              orientation,
              layout.facecam,
              galleryEditGeometry(edit, media),
            ),
            region: layout.facecam,
            captions: edit.captionsEnabled,
            version: null,
            cameraSize: layout.cameraSize,
            cameraX: layout.cameraX,
            cameraY: layout.cameraY,
            placementMode: layout.placementMode,
          });
          continue;
        }
        const next = await onExportAssembly(
          orientation === "horizontal" ? "horizontal" : "vertical",
          layout,
          false,
        );
        const path = registeredGenerateOutputPath(
          next.exports,
          orientation === "horizontal" ? "horizontal" : "vertical",
        );
        if (path) {
          await revealLibraryAsset(path);
        }
      }
      setNote("Export is ready. Original recordings stay intact.");
    } catch (err: unknown) {
      setNote(
        creatorSafeGalleryMessage(err instanceof Error ? err.message : String(err)),
      );
    } finally {
      setBusy(false);
      setExportConfirmIds(null);
    }
  }

  function cardStill(card: GalleryCard): {
    state: "ready" | "preparing" | "failed";
    path: string | null;
  } {
    const layout = galleryAssemblyLayout(card.edit, media, aspect);
    const key = galleryThumbnailCacheKey({
      projectId: project.projectId,
      momentId: card.momentId,
      aspect,
      startMs: card.startMs,
      endMs: card.endMs,
      layout: layout.layout,
      facecam: layout.facecam,
    });
    const cachedStill = stills[key] ?? readCachedGalleryStill(key);
    const resolved = resolveGalleryThumbnail({
      momentPreviewPath: card.thumbnailPath,
      mediaThumbnailPath: media?.thumbnailPath ?? null,
      cachedStill,
      capturePending: Boolean(media) && !cachedStill && !failedStills[key],
      captureFailed: Boolean(failedStills[key]) || !media,
    });
    return {
      state:
        resolved.state === "ready"
          ? "ready"
          : resolved.state === "failed"
            ? "failed"
            : "preparing",
      path: thumbnailSrc(resolved.path),
    };
  }

  const recommendedCount = cards.filter((card) => card.queue === "recommended").length;
  const needsReviewCount = cards.filter((card) => card.queue === "needs-review").length;
  const mediaDurationMs = media?.probe?.durationMs ?? Math.max(...cards.map((card) => card.endMs), 1000);

  return (
    <section className="workspace results-gallery" data-testid="results-gallery">
      <header className="results-gallery-head">
        <div>
          <h1>Highlights</h1>
        </div>
        <div className="results-gallery-toolbar">
          <button
            type="button"
            className={state.mode === "grid" ? "primary" : "ghost"}
            data-testid="gallery-mode-grid"
            onClick={() => persist({ ...state, mode: "grid" })}
          >
            Grid
          </button>
          <button
            type="button"
            className={state.mode === "swipe" ? "primary" : "ghost"}
            data-testid="gallery-mode-swipe"
            onClick={() => persist({ ...state, mode: "swipe" })}
          >
            Swipe review
          </button>
          <button
            type="button"
            className={aspect === "vertical" ? "primary" : "ghost"}
            data-testid="gallery-browse-vertical"
            onClick={() => setAspect("vertical")}
          >
            Vertical
          </button>
          <button
            type="button"
            className={aspect === "horizontal" ? "primary" : "ghost"}
            data-testid="gallery-browse-horizontal"
            onClick={() => setAspect("horizontal")}
          >
            Horizontal
          </button>
        </div>
      </header>
      <div className="results-gallery-queues" role="tablist" aria-label="Highlight queues">
        <QueueTab
          id="recommended"
          label={`Recommended (${recommendedCount})`}
          active={state.queue === "recommended"}
          onSelect={() => {
            persist({ ...state, queue: "recommended" });
            setPage(0);
          }}
        />
        <QueueTab
          id="needs-review"
          label={`Needs Review (${needsReviewCount})`}
          active={state.queue === "needs-review"}
          onSelect={() => {
            persist({ ...state, queue: "needs-review" });
            setPage(0);
          }}
        />
        <QueueTab
          id="passed"
          label="Passed"
          active={state.queue === "passed"}
          onSelect={() => {
            persist({ ...state, queue: "passed" });
            setPage(0);
          }}
        />
      </div>
      {engineIdentity && !engineIdentity.matches ? (
        <p className="notice" data-testid="gallery-engine-unavailable">
          {creatorEngineMismatchMessage(engineIdentity)}
        </p>
      ) : null}
      <span hidden data-testid="gallery-player-bound">
        {`${cards.filter((card) => card.decision === "approved").length} approved`}
      </span>
      {state.mode === "swipe" && !editingCard ? (
        <div
          className="results-gallery-swipe panel"
          data-testid="gallery-swipe"
          onPointerDown={(event) => {
            swipeStartX.current = event.clientX;
          }}
          onPointerUp={(event) => {
            if (swipeStartX.current == null || !swipeCard) {
              return;
            }
            const decision = swipeDecisionFromDelta(event.clientX - swipeStartX.current);
            swipeStartX.current = null;
            if (decision) {
              void persistDecision(swipeCard.momentId, decision);
            }
          }}
        >
          {swipeCard ? (
            <>
              <GalleryPreview
                card={swipeCard}
                aspect={aspect}
                playback={playback}
                spec={exportSpec}
                captionFrame={captionFrame}
                videoRef={videoRef}
                onTime={setPlayheadMs}
                interactiveFloating={canDragWebcam}
                onFloatingCameraChange={applyWebcamControls}
                holdPortraitCrop={needsWebcam}
              />
              <div className="results-gallery-swipe-meta">
                <strong>{swipeCard.title}</strong>
                <span>{formatDuration(swipeCard.durationMs)}</span>
              </div>
              <div className="results-gallery-actions">
                <button
                  type="button"
                  className="ghost"
                  data-testid="gallery-swipe-pass"
                  onClick={() => void persistDecision(swipeCard.momentId, "passed")}
                >
                  Pass
                </button>
                <button
                  type="button"
                  className="ghost"
                  data-testid="gallery-swipe-undo"
                  onClick={() => void undoLast()}
                >
                  Undo
                </button>
                <button
                  type="button"
                  className="ghost"
                  data-testid="gallery-swipe-edit"
                  onClick={() => {
                    setEditingId(swipeCard.momentId);
                    setActiveMomentId(swipeCard.momentId);
                    setLiveEdit(swipeCard.edit);
                    setUndoEdits([]);
                    setRedoEdits([]);
                  }}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="primary"
                  data-testid="gallery-swipe-approve"
                  onClick={() => void persistDecision(swipeCard.momentId, "approved")}
                >
                  Approve
                </button>
              </div>
            </>
          ) : (
            <p className="empty">No clips left in this queue.</p>
          )}
        </div>
      ) : editingCard ? (
        <div className="results-gallery-editor panel" data-testid="gallery-quick-edit-stage">
          <GalleryPreview
            card={editingCard}
            aspect={aspect}
            playback={playback}
            spec={exportSpec}
            captionFrame={captionFrame}
            videoRef={videoRef}
            onTime={setPlayheadMs}
            interactiveFloating={canDragWebcam}
            onFloatingCameraChange={applyWebcamControls}
            holdPortraitCrop={needsWebcam}
          />
          {needsWebcam ? (
            <div className="notice" data-testid="gallery-webcam-needed">
              <p>{WEBCAM_SELECT_PROMPT}</p>
              {playback?.src ? (
                <WebcamRegionPicker
                  src={playback.src}
                  onSelect={(crop) => {
                    const next = sanitizeGalleryCardEdit(
                      {
                        ...(liveEdit ?? editingCard.edit),
                        layout:
                          (liveEdit ?? editingCard.edit).layout === "balanced"
                            ? "balanced"
                            : "floating",
                        facecam: crop,
                        facecamSource: "manual",
                      },
                      media,
                    );
                    pushLiveEdit(next);
                  }}
                />
              ) : null}
            </div>
          ) : null}
          <GalleryQuickEdit
            edit={liveEdit ?? editingCard.edit}
            trimWindow={galleryTrimWindow({
              startMs: Math.min(
                editingCard.startMs,
                (liveEdit ?? editingCard.edit).startMs,
              ),
              endMs: Math.max(
                editingCard.endMs,
                (liveEdit ?? editingCard.edit).endMs,
              ),
              durationMs: mediaDurationMs,
            })}
            recordingCrop={media?.webcamGeometry?.crop ?? ""}
            aspect={aspect}
            onAspect={setAspect}
            canUndo={undoEdits.length > 0}
            canRedo={redoEdits.length > 0}
            onUndo={() => {
              const previous = undoEdits.at(-1);
              if (!previous || !liveEdit) {
                return;
              }
              setRedoEdits((current) => [...current, liveEdit]);
              setUndoEdits((current) => current.slice(0, -1));
              setLiveEdit(previous);
            }}
            onRedo={() => {
              const next = redoEdits.at(-1);
              if (!next || !liveEdit) {
                return;
              }
              setUndoEdits((current) => [...current, liveEdit]);
              setRedoEdits((current) => current.slice(0, -1));
              setLiveEdit(next);
            }}
            onChange={pushLiveEdit}
            onCancel={() => {
              setEditingId(null);
              setLiveEdit(null);
            }}
            onSave={(edit) =>
              void saveEdit(editingCard, sanitizeGalleryCardEdit(edit, media))
            }
            onExport={() => setExportConfirmIds([editingCard.momentId])}
          />
        </div>
      ) : (
        <>
          <div
            className={`results-gallery-grid ${aspect === "horizontal" ? "is-horizontal" : "is-vertical"}`}
            data-testid="gallery-grid"
            data-aspect={aspect}
          >
            {pageCards.map((card) => {
              const still = cardStill(card);
              const selected = selectedIds.includes(card.momentId);
              return (
                <article
                  key={card.momentId}
                  className={[
                    "panel results-gallery-card",
                    activeMomentId === card.momentId ? "is-active" : "",
                    selected ? "is-selected" : "",
                    aspect === "horizontal" ? "is-horizontal" : "is-vertical",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  data-testid={`gallery-card-${card.momentId}`}
                  onClick={() => setActiveMomentId(card.momentId)}
                >
                  <label
                    className="results-gallery-select"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <input
                      type="checkbox"
                      checked={selected}
                      aria-label={`Select ${card.title}`}
                      data-testid={`gallery-select-${card.momentId}`}
                      onChange={() =>
                        setSelectedIds((current) =>
                          current.includes(card.momentId)
                            ? current.filter((id) => id !== card.momentId)
                            : [...current, card.momentId],
                        )
                      }
                    />
                    Select
                  </label>
                  {activeMomentId === card.momentId ? (
                    <>
                      <GalleryPreview
                        card={card}
                        aspect={aspect}
                        playback={playback}
                        spec={exportSpec}
                        captionFrame={captionFrame}
                        videoRef={videoRef}
                        onTime={setPlayheadMs}
                        interactiveFloating={canDragWebcam}
                        onFloatingCameraChange={applyWebcamControls}
                        holdPortraitCrop={needsWebcam}
                        previewFailed={
                          previewRetry >= GALLERY_PREVIEW_RETRY_LIMIT &&
                          Boolean(playback?.needsPreviewWindow)
                        }
                      />
                      {needsWebcam ? (
                        <div className="notice" data-testid="gallery-webcam-needed">
                          <p>{WEBCAM_SELECT_PROMPT}</p>
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <button
                      type="button"
                      className={`results-gallery-thumb ${aspect === "horizontal" ? "is-horizontal" : "is-vertical"}`}
                      data-testid={`gallery-play-${card.momentId}`}
                      style={{ aspectRatio: galleryCardAspectRatio(aspect) }}
                      onClick={() => setActiveMomentId(card.momentId)}
                    >
                      {still.path ? (
                        <img src={still.path} alt="" />
                      ) : (
                        <span
                          data-testid={
                            still.state === "failed"
                              ? `gallery-thumb-failed-${card.momentId}`
                              : `gallery-thumb-preparing-${card.momentId}`
                          }
                        >
                          {still.state === "failed"
                            ? GALLERY_THUMBNAIL_FAIL_LABEL
                            : GALLERY_THUMBNAIL_PREP_LABEL}
                        </span>
                      )}
                    </button>
                  )}
                  <div className="results-gallery-card-meta">
                    <strong>{card.title}</strong>
                    <span>{formatDuration(card.durationMs)}</span>
                    <span hidden data-testid={`gallery-layout-${card.momentId}`}>
                      {portraitLayoutLabel(card, media, aspect)}
                    </span>
                  </div>
                  <div
                    className="results-gallery-card-actions"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="ghost"
                      data-testid={`gallery-edit-${card.momentId}`}
                      onClick={() => {
                        setEditingId(card.momentId);
                        setActiveMomentId(card.momentId);
                        setLiveEdit(card.edit);
                        setUndoEdits([]);
                        setRedoEdits([]);
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      disabled={busy}
                      data-testid={`gallery-export-${card.momentId}`}
                      onClick={() => setExportConfirmIds([card.momentId])}
                    >
                      Export
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
          {pageCount > 1 ? (
            <div className="results-gallery-pages">
              <button
                type="button"
                className="ghost"
                disabled={page <= 0}
                onClick={() => setPage((value) => Math.max(0, value - 1))}
              >
                Previous
              </button>
              <span>
                Page {Math.min(page, pageCount - 1) + 1} of {pageCount}
              </span>
              <button
                type="button"
                className="ghost"
                disabled={page >= pageCount - 1}
                onClick={() => setPage((value) => Math.min(pageCount - 1, value + 1))}
              >
                Next
              </button>
            </div>
          ) : null}
        </>
      )}
      <div className="results-gallery-batch">
        <button
          type="button"
          className="primary"
          disabled={busy}
          data-testid="gallery-batch-export"
          onClick={() =>
            setExportConfirmIds(galleryBatchExportIds(visible, selectedIds))
          }
        >
          Export selection
        </button>
        <button
          type="button"
          className="ghost"
          data-testid="gallery-undo"
          onClick={() => void undoLast()}
        >
          Undo last decision
        </button>
      </div>
      {exportConfirmIds ? (
        <div
          className="panel results-gallery-export-confirm"
          data-testid="gallery-export-confirm"
          role="dialog"
          aria-modal="true"
        >
          <strong>Export {exportConfirmIds.length} clip{exportConfirmIds.length === 1 ? "" : "s"}?</strong>
          <p>Finished clips are saved to the Media Library. Original recordings stay intact.</p>
          <div className="results-gallery-actions">
            <button type="button" className="ghost" onClick={() => setExportConfirmIds(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="primary"
              data-testid="gallery-export-confirm-go"
              disabled={busy}
              onClick={() => void exportCards(exportConfirmIds, aspect)}
            >
              Export
            </button>
          </div>
        </div>
      ) : null}
      {note ? (
        <p className="banner" role="status">
          {note}
        </p>
      ) : null}
      {capturePlayback?.src &&
      captureCard &&
      !capturePlayback.needsPreviewWindow &&
      galleryCaptureSourceAllowed(dataDir, capturePlayback.sourcePath) ? (
        <GalleryStillCapture
          src={capturePlayback.src}
          seekSecs={captureSeekSecs}
          rangeStartSec={capturePlayback.range.startSec}
          rangeEndSec={capturePlayback.range.endSec}
          layout={galleryAssemblyLayout(captureCard.edit, media, aspect)}
          aspect={aspect}
          onReady={rememberStillForCapture}
          onFailed={() => markStillFailed(captureCard)}
        />
      ) : null}
      <span hidden data-testid="gallery-active-player-count">
        {countActiveGalleryPlayers(activeCard ? [activeCard.momentId] : [])}
      </span>
      <span hidden>{GALLERY_ACTIVE_PLAYER_CAP}</span>
    </section>
  );
}

function portraitLayoutLabel(
  card: GalleryCard,
  media: Project["media"][number] | null,
  aspect: GalleryAspect,
): string {
  if (aspect === "horizontal") {
    return "Horizontal";
  }
  const portrait = resolvePortraitLayout({
    requested: card.edit.layout,
    facecam: card.edit.facecam,
    geometry: galleryEditGeometry(card.edit, media),
  });
  return (
    DIRECTOR_PRESETS.find((preset) => preset.layout === portrait)?.label ??
    "Gameplay Only"
  );
}

function QueueTab({
  id,
  label,
  active,
  onSelect,
}: {
  id: GalleryQueue;
  label: string;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      className={active ? "primary" : "ghost"}
      data-testid={`gallery-queue-${id}`}
      onClick={onSelect}
    >
      {label}
    </button>
  );
}

function GalleryPreview({
  card,
  aspect,
  playback,
  spec,
  captionFrame,
  videoRef,
  onTime,
  interactiveFloating = false,
  onFloatingCameraChange,
  holdPortraitCrop = false,
  previewFailed = false,
}: {
  card: GalleryCard;
  aspect: GalleryAspect;
  playback: ReturnType<typeof resolveGalleryPlayback> | null;
  spec: ReturnType<typeof previewAndRenderSpec>;
  captionFrame: ReturnType<typeof galleryCaptionFrame>;
  videoRef: MutableRefObject<HTMLVideoElement | null>;
  onTime: (ms: number) => void;
  interactiveFloating?: boolean;
  onFloatingCameraChange?: (next: FloatingCameraControls) => void;
  holdPortraitCrop?: boolean;
  previewFailed?: boolean;
}) {
  if (!playback?.src) {
    return (
      <div
        className={`results-gallery-preview is-waiting ${aspect === "horizontal" ? "is-horizontal" : "is-vertical"}`}
        data-testid={previewFailed ? "gallery-preview-failed" : "gallery-preview-waiting"}
      >
        {previewFailed ? GALLERY_THUMBNAIL_FAIL_LABEL : "Preparing preview…"}
      </div>
    );
  }
  return (
    <div
      className={`results-gallery-preview ${aspect === "vertical" ? "is-vertical" : "is-horizontal"}`}
      data-testid="gallery-active-preview"
      data-layout={holdPortraitCrop ? "source" : spec.layout}
    >
      <div
        className={`results-gallery-stage ${aspect === "vertical" ? "is-vertical" : "is-horizontal"}`}
        style={{
          aspectRatio: galleryCardAspectRatio(aspect),
        }}
      >
        <ClipRangeVideo
          ref={(node) => {
            videoRef.current = node;
          }}
          sourcePath={playback.sourcePath}
          src={playback.src}
          range={playback.range}
          startPlaying
          muted={false}
          hideControls
          className={
            aspect === "vertical" && !holdPortraitCrop
              ? "results-gallery-source-hidden"
              : holdPortraitCrop
                ? "results-gallery-source is-contained"
                : "results-gallery-source"
          }
        />
        {aspect === "vertical" && !holdPortraitCrop ? (
          <CompositionCanvas
            sourceRef={videoRef}
            spec={spec}
            interactiveFloating={interactiveFloating}
            onFloatingCameraChange={onFloatingCameraChange}
          />
        ) : null}
        {captionFrame?.phrase ? (
          <p className="editor-caption" data-testid="gallery-caption">
            {captionPreviewTokens(captionFrame).map((token, index) =>
              token.active ? (
                <span key={index} className="editor-caption-active">
                  {token.text}
                </span>
              ) : (
                <span key={index}>{token.text}</span>
              ),
            )}
          </p>
        ) : null}
      </div>
      <ClipRangeControls videoRef={videoRef} range={playback.range} />
      <GalleryClock
        videoRef={videoRef}
        startMs={card.startMs}
        bounded={playback.usesBoundedWindow}
        windowStartMs={playback.windowStartMs}
        onTime={onTime}
      />
    </div>
  );
}

function GalleryClock({
  videoRef,
  startMs,
  bounded,
  windowStartMs,
  onTime,
}: {
  videoRef: MutableRefObject<HTMLVideoElement | null>;
  startMs: number;
  bounded: boolean;
  windowStartMs: number;
  onTime: (ms: number) => void;
}) {
  useEffect(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    const sync = () => {
      const sourceMs = bounded
        ? windowStartMs + video.currentTime * 1000
        : video.currentTime * 1000;
      onTime(Math.max(startMs, Math.round(sourceMs)));
    };
    video.addEventListener("timeupdate", sync);
    return () => video.removeEventListener("timeupdate", sync);
  }, [bounded, onTime, startMs, videoRef, windowStartMs]);
  return null;
}

function GalleryQuickEdit({
  edit,
  trimWindow,
  recordingCrop,
  aspect,
  onAspect,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onChange,
  onCancel,
  onSave,
  onExport,
}: {
  edit: GalleryCardEdit;
  trimWindow: { minMs: number; maxMs: number };
  recordingCrop: string;
  aspect: GalleryAspect;
  onAspect: (aspect: GalleryAspect) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onChange: (edit: GalleryCardEdit) => void;
  onCancel: () => void;
  onSave: (edit: GalleryCard["edit"]) => void;
  onExport: () => void;
}) {
  const startLabel = formatDuration(edit.startMs);
  const endLabel = formatDuration(edit.endMs);
  const durationLabel = formatDuration(Math.max(0, edit.endMs - edit.startMs));
  return (
    <div className="results-gallery-edit" data-testid="gallery-quick-edit">
      <h2>Quick Edit</h2>
      <div className="results-gallery-toolbar">
        <button
          type="button"
          className={aspect === "vertical" ? "primary" : "ghost"}
          onClick={() => onAspect("vertical")}
        >
          Vertical
        </button>
        <button
          type="button"
          className={aspect === "horizontal" ? "primary" : "ghost"}
          onClick={() => onAspect("horizontal")}
        >
          Horizontal
        </button>
      </div>
      <p className="results-gallery-timecodes" data-testid="gallery-trim-labels">
        Start {startLabel} · End {endLabel} · Duration {durationLabel}
      </p>
      <div className="results-gallery-trim" data-testid="gallery-trim-timeline">
        <input
          type="range"
          min={trimWindow.minMs}
          max={trimWindow.maxMs}
          step={GALLERY_TRIM_STEP_MS}
          aria-label="Clip start"
          data-testid="gallery-trim-start"
          value={edit.startMs}
          onChange={(event) =>
            onChange({
              ...edit,
              startMs: Math.min(
                Number(event.target.value),
                edit.endMs - GALLERY_TRIM_STEP_MS,
              ),
            })
          }
        />
        <input
          type="range"
          min={trimWindow.minMs}
          max={trimWindow.maxMs}
          step={GALLERY_TRIM_STEP_MS}
          aria-label="Clip end"
          data-testid="gallery-trim-end"
          value={edit.endMs}
          onChange={(event) =>
            onChange({
              ...edit,
              endMs: Math.max(
                Number(event.target.value),
                edit.startMs + GALLERY_TRIM_STEP_MS,
              ),
            })
          }
        />
      </div>
      <fieldset className="results-gallery-captions">
        <legend>Captions</legend>
        <label>
          <input
            type="checkbox"
            data-testid="gallery-captions-toggle"
            checked={edit.captionsEnabled}
            onChange={(event) =>
              onChange({ ...edit, captionsEnabled: event.target.checked })
            }
          />
          Show captions
        </label>
        <div className="results-gallery-layouts">
          <button
            type="button"
            className={edit.captionStyle === "classic" ? "ghost" : "primary"}
            data-testid="gallery-caption-dynamic"
            onClick={() => onChange({ ...edit, captionStyle: "dynamic" })}
          >
            Dynamic captions
          </button>
          <button
            type="button"
            className={edit.captionStyle === "classic" ? "primary" : "ghost"}
            data-testid="gallery-caption-classic"
            onClick={() => onChange({ ...edit, captionStyle: "classic" })}
          >
            Classic captions
          </button>
        </div>
      </fieldset>
      {aspect === "vertical" ? (
        <>
          <div className="results-gallery-layouts">
            {DIRECTOR_PRESETS.filter((preset) => preset.layout !== "full").map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={edit.layout === preset.layout ? "primary" : "ghost"}
                data-testid={`gallery-layout-${preset.id}`}
                onClick={() => {
                  const next = applyGalleryWebcamLayout(edit, preset.layout, recordingCrop);
                  onChange(next.edit);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <div className="results-gallery-layouts">
            {(["left", "center", "right"] as const).map((framing) => (
              <button
                key={framing}
                type="button"
                className={edit.gameplayFraming === framing ? "primary" : "ghost"}
                data-testid={`gallery-framing-${framing}`}
                onClick={() => onChange({ ...edit, gameplayFraming: framing })}
              >
                {framing === "center" ? "Center gameplay" : `${framing[0]!.toUpperCase()}${framing.slice(1)} gameplay`}
              </button>
            ))}
          </div>
        </>
      ) : null}
      <div className="results-gallery-actions">
        <button type="button" className="ghost" disabled={!canUndo} onClick={onUndo}>
          Undo
        </button>
        <button type="button" className="ghost" disabled={!canRedo} onClick={onRedo}>
          Redo
        </button>
        <button type="button" className="ghost" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="ghost"
          data-testid="gallery-edit-export"
          onClick={onExport}
        >
          Export
        </button>
        <button
          type="button"
          className="primary"
          data-testid="gallery-edit-save"
          onClick={() => onSave(edit)}
        >
          Save
        </button>
      </div>
    </div>
  );
}
