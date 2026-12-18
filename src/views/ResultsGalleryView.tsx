import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";

import { ClipRangeVideo } from "../components/ClipRangeVideo";
import { CompositionCanvas } from "../components/CompositionCanvas";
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
import { registeredGenerateOutputPath } from "../lib/generateOutputFolder";
import {
  GALLERY_ACTIVE_PLAYER_CAP,
  GALLERY_PAGE_SIZE,
  applyGalleryDecision,
  applyGalleryWebcamLayout,
  boundGalleryPreviewCache,
  countActiveGalleryPlayers,
  createGalleryPreviewCache,
  defaultCardEdit,
  galleryAssemblyLayout,
  galleryBatchExportIds,
  galleryCaptionFrame,
  galleryCardsFromProject,
  galleryExportLayout,
  libraryDecisionForGallery,
  sanitizeGalleryCardEdit,
  lookupGalleryPreviewCache,
  nextUndecidedCard,
  paginateGalleryCards,
  persistGalleryEdit,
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
  onOpenStudio?: () => void;
}

export function ResultsGalleryView({
  project,
  previewOrigin,
  dataDir = "",
  engineIdentity = null,
  onRequestPreviewWindow,
  onExportAssembly,
  onOpenStudio,
}: ResultsGalleryViewProps) {
  const [state, setState] = useState<GalleryPersistedState>(() =>
    readGalleryState(project.projectId),
  );
  const [page, setPage] = useState(0);
  const [activeMomentId, setActiveMomentId] = useState<string | null>(null);
  const [aspect, setAspect] = useState<GalleryAspect>("vertical");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [liveEdit, setLiveEdit] = useState<GalleryCardEdit | null>(null);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cacheRef = useRef(createGalleryPreviewCache());
  const swipeStartX = useRef<number | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null) as MutableRefObject<HTMLVideoElement | null>;

  useEffect(() => {
    setState(readGalleryState(project.projectId));
    setPage(0);
    setActiveMomentId(null);
    setSelectedIds([]);
    setEditingId(null);
    setLiveEdit(null);
  }, [project.projectId]);

  const persist = (next: GalleryPersistedState) => {
    setState(next);
    writeGalleryState(project.projectId, next);
  };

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
    activeLayout.layout === "floating";
  const previewStartMs = liveEdit?.startMs ?? activeCard?.startMs ?? 0;
  const previewEndMs = liveEdit?.endMs ?? activeCard?.endMs ?? 0;
  const cachedPreview = activeCard
    ? lookupGalleryPreviewCache(cacheRef.current, previewStartMs)
    : null;
  const playback =
    media && activeCard
      ? resolveGalleryPlayback({
          media,
          startMs: previewStartMs,
          endMs: previewEndMs,
          previewOrigin,
          dataDir,
          cachedPreviewPath: cachedPreview,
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
          fallbackText: activeCard.title,
        })
      : null;

  useEffect(() => {
    if (!activeCard || !media || !onRequestPreviewWindow || !playback?.needsPreviewWindow) {
      return;
    }
    void onRequestPreviewWindow(media.mediaId, activeCard.startMs).catch((err: unknown) => {
      setNote(err instanceof Error ? err.message : String(err));
    });
  }, [activeCard, media, onRequestPreviewWindow, playback?.needsPreviewWindow]);

  useEffect(() => {
    if (!media?.previewPath || media.previewWindowStartMs == null) {
      return;
    }
    cacheRef.current = boundGalleryPreviewCache(
      cacheRef.current,
      media.previewWindowStartMs,
      media.previewPath,
    );
  }, [media?.previewPath, media?.previewWindowStartMs]);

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
        if (card.libraryItemId) {
          await exportScannerEncounter({
            itemId: card.libraryItemId,
            orientation: orientation === "horizontal" ? "horizontal" : "vertical",
            layout: galleryExportLayout(
              layout.layout,
              orientation,
              layout.facecam,
              media?.webcamGeometry,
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
      setNote("Full-quality export finished. Original recordings stay intact.");
    } catch (err: unknown) {
      setNote(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function toggleSelected(momentId: string) {
    setSelectedIds((current) =>
      current.includes(momentId)
        ? current.filter((id) => id !== momentId)
        : [...current, momentId],
    );
  }

  const recommendedCount = cards.filter((card) => card.queue === "recommended").length;
  const needsReviewCount = cards.filter((card) => card.queue === "needs-review").length;
  const passedCount = cards.filter((card) => card.decision === "passed").length;
  const approvedCount = cards.filter((card) => card.decision === "approved").length;

  return (
    <section className="workspace results-gallery" data-testid="results-gallery">
      <header className="results-gallery-head">
        <div>
          <p className="eyebrow">Highlights</p>
          <h1>Playable clips</h1>
          <p className="lede">
            Vertical clips use accepted portrait layouts. Browse vertical or
            horizontal, then export when a clip is ready.
          </p>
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
          <button
            type="button"
            className="ghost"
            data-testid="gallery-aspect-toggle"
            onClick={() => setAspect((value) => (value === "vertical" ? "horizontal" : "vertical"))}
          >
            {aspect === "vertical" ? "Horizontal preview" : "Vertical preview"}
          </button>
          {onOpenStudio ? (
            <button type="button" className="ghost" onClick={onOpenStudio}>
              Open studio
            </button>
          ) : null}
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
          label={`Passed (${passedCount})`}
          active={state.queue === "passed"}
          onSelect={() => {
            persist({ ...state, queue: "passed" });
            setPage(0);
          }}
        />
      </div>
      <p className="notice" data-testid="gallery-player-bound">
        {`One active player · ${approvedCount} approved`}
        {engineIdentity && !engineIdentity.matches ? ` · ${engineIdentity.refuseMessage}` : ""}
      </p>
      {state.mode === "swipe" ? (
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
              />
              <div className="results-gallery-swipe-meta">
                <strong>{swipeCard.title}</strong>
                <span>{formatDuration(swipeCard.durationMs)}</span>
                <span>{portraitLayoutLabel(swipeCard, media, aspect)}</span>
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
      ) : (
        <>
          <div className="results-gallery-grid" data-testid="gallery-grid">
            {pageCards.map((card) => (
              <article
                key={card.momentId}
                className={[
                  "panel results-gallery-card",
                  activeMomentId === card.momentId ? "is-active" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                data-testid={`gallery-card-${card.momentId}`}
              >
                <label className="results-gallery-select">
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(card.momentId)}
                    onChange={() => toggleSelected(card.momentId)}
                  />
                  Select
                </label>
                {activeMomentId === card.momentId ? (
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
                  />
                ) : (
                  <button
                    type="button"
                    className="results-gallery-thumb"
                    data-testid={`gallery-play-${card.momentId}`}
                    onClick={() => setActiveMomentId(card.momentId)}
                  >
                    {card.thumbnailPath ? (
                      <img src={card.thumbnailPath} alt="" />
                    ) : (
                      <span>Play preview</span>
                    )}
                  </button>
                )}
                <div className="results-gallery-card-meta">
                  <strong>{card.title}</strong>
                  <span>{formatDuration(card.durationMs)}</span>
                  <span data-testid={`gallery-layout-${card.momentId}`}>
                    {portraitLayoutLabel(card, media, aspect)}
                  </span>
                </div>
                <div className="results-gallery-card-actions">
                  <button
                    type="button"
                    className="ghost"
                    data-testid={`gallery-edit-${card.momentId}`}
                    onClick={() => {
                      setEditingId(card.momentId);
                      setActiveMomentId(card.momentId);
                      setLiveEdit(card.edit);
                    }}
                  >
                    Quick Edit
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    disabled={busy}
                    data-testid={`gallery-export-${card.momentId}`}
                    onClick={() => void exportCards([card.momentId], aspect)}
                  >
                    Export
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    disabled={busy}
                    data-testid={`gallery-download-${card.momentId}`}
                    onClick={() => void exportCards([card.momentId], aspect)}
                  >
                    Download
                  </button>
                </div>
              </article>
            ))}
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
            void exportCards(galleryBatchExportIds(visible, selectedIds), aspect)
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
      {note ? (
        <p className="banner" role="status">
          {note}
        </p>
      ) : null}
      {editingCard ? (
        <GalleryQuickEdit
          edit={liveEdit ?? editingCard.edit}
          recordingCrop={media?.webcamGeometry?.crop ?? ""}
          onChange={setLiveEdit}
          onCancel={() => {
            setEditingId(null);
            setLiveEdit(null);
          }}
          onSave={(edit) =>
            void saveEdit(editingCard, sanitizeGalleryCardEdit(edit, media))
          }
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
    return "Horizontal Full";
  }
  const portrait = resolvePortraitLayout({
    requested: card.edit.layout,
    facecam: card.edit.facecam,
    geometry: media?.webcamGeometry,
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
}) {
  if (!playback?.src) {
    return (
      <div className="results-gallery-preview is-waiting" data-testid="gallery-preview-waiting">
        Preparing preview…
      </div>
    );
  }
  return (
    <div
      className={`results-gallery-preview ${aspect === "vertical" ? "is-vertical" : "is-horizontal"}`}
      data-testid="gallery-active-preview"
      data-layout={spec.layout}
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
        className={aspect === "vertical" ? "results-gallery-source-hidden" : "results-gallery-source"}
      />
      {aspect === "vertical" ? (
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
  recordingCrop,
  onChange,
  onCancel,
  onSave,
}: {
  edit: GalleryCardEdit;
  recordingCrop: string;
  onChange: (edit: GalleryCardEdit) => void;
  onCancel: () => void;
  onSave: (edit: GalleryCard["edit"]) => void;
}) {
  return (
    <div className="results-gallery-edit panel" data-testid="gallery-quick-edit">
      <h2>Quick Edit</h2>
      <p className="lede">
        Drag or resize the webcam on the shared preview. Preview and export use
        the same composition.
      </p>
      <label>
        Start (ms)
        <input
          type="number"
          data-testid="gallery-trim-start"
          value={edit.startMs}
          onChange={(event) =>
            onChange({ ...edit, startMs: Number(event.target.value) })
          }
        />
      </label>
      <label>
        End (ms)
        <input
          type="number"
          data-testid="gallery-trim-end"
          value={edit.endMs}
          onChange={(event) =>
            onChange({ ...edit, endMs: Number(event.target.value) })
          }
        />
      </label>
      <label>
        <input
          type="checkbox"
          data-testid="gallery-captions-toggle"
          checked={edit.captionsEnabled}
          onChange={(event) =>
            onChange({ ...edit, captionsEnabled: event.target.checked })
          }
        />
        Captions
      </label>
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
      <div className="results-gallery-actions">
        <button type="button" className="ghost" onClick={onCancel}>
          Cancel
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
