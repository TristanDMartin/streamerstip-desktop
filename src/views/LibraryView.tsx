import { ClipRangeControls, ClipRangeVideo } from "../components/ClipRangeVideo";
import { ClipStillThumb } from "../components/ClipStillThumb";
import { CompositionCanvas } from "../components/CompositionCanvas";
import { isHeavyLibraryPreviewSource, resolveClipPlayback } from "../lib/clipPlayback";
import {
  highlightClassification,
  HIGHLIGHT_CLASSIFICATION_FILTERS,
  isBoilerplateEditorialExplanation,
  shouldShowWhyWorthClipping,
} from "../lib/highlightClassification";
import { applyCanonicalMediaContract } from "../lib/highlightDedupe";
import { convertFileSrc } from "@tauri-apps/api/core";
import { DragEvent, MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  addItemToFolder,
  createFolder,
  deleteFolder,
  favoriteItem,
  exportScannerEncounter,
  indexProjectMedia,
  listLibrary,
  moveFolder,
  permanentlyDeleteItem,
  pickVideo,
  relinkItem,
  renameFolder,
  renameLibraryItem,
  restoreItem,
  revealLibraryAsset,
  saveHighlightBounds,
  recordHighlightFeedback,
  trashItem,
} from "../api";
import { formatDuration, formatWhen } from "../lib/format";
import { creatorSafeCreatorMessage } from "../lib/enginePin";
import { GALLERY_PREVIEW_RETRY_LIMIT, gallerySeekCandidatesSec, galleryStillNeedsCapture, galleryThumbnailCacheKey, readCachedGalleryStill } from "../lib/galleryThumbnails";
import { pathWithinDataDir, videoPlaybackSrc } from "../lib/mediaPlaybackUrl";
import {
  previewAndRenderSpec,
  resolvePortraitLayout,
} from "../lib/generateComposition";
import {
  galleryExportLayout,
  librarySharedComposition,
  mediaFromLibraryItem,
  persistLibraryGalleryCamera,
  resolveGalleryPlayback,
} from "../lib/resultsGallery";
import {
  groupLibraryClips,
  isLibraryClipFile,
  libraryClipFormats,
  libraryFileExists,
} from "../lib/libraryClipGroups";
import { defaultAssemblyLayout } from "../lib/exportCompositionSpec";
import { layoutNeedsFacecam } from "../lib/studioLayout";
import { reliableWebcamCrop } from "../lib/webcamGeometry";
import type { FloatingCameraControls } from "../lib/floatingWebcamInteraction";
import {
  ASPECT_FILTERS,
  canMoveFolder,
  childFolders,
  dropActionForPayload,
  folderDropTargetId,
  isMediaLibraryFile,
  isOriginalLibraryItem,
  friendlyRecordingName,
  isVideoFile,
  libraryDragData,
  LIBRARY_DRAG_MIME,
  matchesLibraryQuery,
  parseLibraryDragData,
  sortLibraryItems,
  visibleLibraryItems,
  type LibraryFilter,
  type LibrarySort,
} from "../lib/library";
import type { EncounterBounds, LibraryCatalog, LibraryFolder, LibraryItem, MediaAsset, Project } from "../types";
import { alignLibraryItemsToProjectHighlights } from "../lib/highlightIdentity";
import {
  homeHighlightCounts,
  homeHighlightCountsFromProject,
  libraryCreatorTitle,
} from "../lib/creatorProjects";

const EMPTY: LibraryCatalog = { folders: [], items: [], memberships: [] };

interface LibraryViewProps {
  projectId?: string | null;
  project?: Project | null;
  projectMedia?: MediaAsset[];
  previewOrigin?: string;
  dataDir?: string;
  initialFilter?: LibraryFilter;
  highlights?: boolean;
  onRequestPreviewWindow?: (
    mediaId: string,
    startMs?: number,
    prefetch?: boolean,
  ) => Promise<void>;
  onOpenHighlight?: (itemId: string, version: string | null) => Promise<void>;
  /** Open a linked project in the studio (originals / indexed media). */
  onOpenProject?: (projectId: string) => void;
}

function readDragPayload(event: DragEvent): ReturnType<typeof parseLibraryDragData> {
  const transfer = event.dataTransfer;
  if (!transfer) {
    return null;
  }
  return parseLibraryDragData(
    transfer.getData(LIBRARY_DRAG_MIME) || transfer.getData("text/plain"),
  );
}

export function LibraryView({ projectId, project = null, projectMedia = [], previewOrigin = "", dataDir = "", initialFilter = "all", highlights = false, onRequestPreviewWindow, onOpenHighlight, onOpenProject }: LibraryViewProps) {
  const [catalog, setCatalog] = useState<LibraryCatalog>(EMPTY);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<LibrarySort>("date");
  const [filter, setFilter] = useState<LibraryFilter>(initialFilter);
  const [classificationFilter, setClassificationFilter] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const rangeAnchor = useRef<number | null>(null);

  useEffect(() => {
    setFilter(initialFilter);
  }, [initialFilter]);

  const refresh = useCallback(async () => {
    const next = await listLibrary();
    setCatalog(next);
    setStatus("ready");
    setError(null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    void refresh().catch((err: unknown) => {
      if (cancelled) {
        return;
      }
      setStatus("error");
      setError(err instanceof Error ? err.message : String(err));
    });
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  async function run(action: () => Promise<LibraryCatalog | void>) {
    setError(null);
    try {
      const next = await action();
      if (next) {
        setCatalog(next);
        setStatus("ready");
      } else {
        await refresh();
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const folders = catalog.folders;
  const selectedFolder = folders.find((folder) => folder.id === filter) ?? null;
  const items = useMemo(() => {
    const visible = visibleLibraryItems(catalog.items, catalog.memberships, filter);
    const matched = visible.filter((item) => {
      if (!highlights) return matchesLibraryQuery(item, query);
      if (!item.encounter) return false;
      const classification = highlightClassification(item.encounter);
      if (classificationFilter && classification !== classificationFilter) return false;
      const details = [classification, item.encounter.reason, item.encounter.editorial?.explanation, item.encounter.editorial?.factual];
      return matchesLibraryQuery(item, query) || details.some((value) => value?.toLowerCase().includes(query.trim().toLowerCase()));
    });
    const mediaMatched =
      highlights || filter === "trash"
        ? matched
        : matched.filter((item) => isMediaLibraryFile(item));
    const sorted = sortLibraryItems(mediaMatched, sort);
    // Trash keeps every record so creators can restore consolidated duplicates.
    if (filter === "trash") return sorted;
    // Highlights still contract overlapping candidates. Media Library lists files.
    const contracted = highlights ? applyCanonicalMediaContract(sorted) : sorted;
    if (!highlights || !project?.moments.length) {
      return contracted;
    }
    return alignLibraryItemsToProjectHighlights(contracted, project);
  }, [catalog.items, catalog.memberships, filter, query, sort, highlights, classificationFilter, project]);
  const clipGroups = useMemo(
    () => (highlights ? items.map((item) => ({
      key: item.id,
      item,
      horizontal: null,
      vertical: null,
      extras: [],
    })) : groupLibraryClips(items)),
    [highlights, items],
  );
  const highlightCounts = useMemo(() => {
    if (project?.moments.length) {
      return homeHighlightCountsFromProject(project);
    }
    return homeHighlightCounts(catalog.items);
  }, [catalog.items, project]);

  // Keep bulk selection and filtering over the full catalog. Only materialize
  // one page of variable-height cards and one explicitly requested decoder.
  const pageSize = 24;
  const [page, setPage] = useState(0);
  const [capturedIds, setCapturedIds] = useState<string[]>([]);
  const [failedIds, setFailedIds] = useState<string[]>([]);
  const [previewRetry, setPreviewRetry] = useState(0);
  const [preview, setPreview] = useState<{ id: string; seek?: number } | null>(null);
  const pages = Math.max(1, Math.ceil((highlights ? items.length : clipGroups.length) / pageSize));
  const current = Math.min(page, pages - 1);
  const offset = current * pageSize;
  const grid = useRef<HTMLUListElement>(null);
  useEffect(() => {
    setPage(0);
    setPreview(null);
  }, [filter, query, sort, highlights, classificationFilter]);
  useEffect(() => {
    const pageItems = highlights
      ? items.slice(offset, offset + pageSize)
      : clipGroups.slice(offset, offset + pageSize).map((group) => group.item);
    if (preview && !pageItems.some(item => item.id === preview.id)) {
      setPreview(null);
    }
  }, [clipGroups, highlights, items, offset, preview]);
  function changePage(next: number) {
    setPreview(null);
    setPage(next);
    grid.current?.scrollIntoView?.({ block: "start" });
  }
  const sharedStillPath =
    catalog.items.find((item) => item.kind === "original" && item.thumbnailPath)
      ?.thumbnailPath ??
    projectMedia[0]?.thumbnailPath ??
    null;
  const pageItems = highlights
    ? items.slice(offset, offset + pageSize)
    : clipGroups.slice(offset, offset + pageSize).map((group) => group.item);
  const captureItem =
    pageItems.find((item) => {
      if (
        !item.encounter ||
        capturedIds.includes(item.id) ||
        failedIds.includes(item.id)
      ) {
        return false;
      }
      const startMs = Math.round((item.encounter.startSec ?? 0) * 1000);
      const endMs = Math.round((item.encounter.endSec ?? 0) * 1000);
      const composition = librarySharedComposition({
        item,
        layout: "floating",
        facecam: item.webcamGeometry?.crop ?? "",
        aspect: "vertical",
      });
      const cached = readCachedGalleryStill(
        galleryThumbnailCacheKey({
          projectId: item.projectId ?? "library",
          momentId: item.id,
          aspect: "vertical",
          startMs,
          endMs,
          layout: composition.layout,
          facecam: composition.facecam,
        }),
      );
      return galleryStillNeedsCapture({
        aspect: "vertical",
        cachedStill: cached,
        momentPreviewPath: item.thumbnailPath,
        mediaThumbnailPath: sharedStillPath,
      });
    }) ??
    pageItems.find(
      (item) =>
        isLibraryClipFile(item) &&
        !item.missing &&
        !item.thumbnailPath &&
        !capturedIds.includes(item.id) &&
        !failedIds.includes(item.id),
    ) ??
    null;
  const captureMedia =
    projectMedia.find((media) => media.originalPath === captureItem?.sourcePath) ??
    (captureItem ? mediaFromLibraryItem(captureItem) : null);
  const captureStartMs = Math.round((captureItem?.encounter?.startSec ?? 0) * 1000);
  const capturePlayback =
    captureMedia && captureItem
      ? resolveGalleryPlayback({
          media: captureMedia,
          startMs: captureStartMs,
          endMs: Math.round((captureItem.encounter?.endSec ?? 0) * 1000),
          previewOrigin,
          dataDir,
        })
      : null;
  useEffect(() => {
    setPreviewRetry(0);
  }, [captureItem?.id]);

  useEffect(() => {
    if (
      !captureItem?.encounter ||
      !captureMedia ||
      !onRequestPreviewWindow ||
      !capturePlayback?.needsPreviewWindow
    ) {
      return;
    }
    if (previewRetry >= GALLERY_PREVIEW_RETRY_LIMIT) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void onRequestPreviewWindow(captureMedia.mediaId, captureStartMs, true).finally(
        () => {
          if (!cancelled) {
            setPreviewRetry((current) => current + 1);
          }
        },
      );
    }, previewRetry === 0 ? 0 : 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    captureItem?.id,
    captureMedia?.mediaId,
    capturePlayback?.needsPreviewWindow,
    captureStartMs,
    onRequestPreviewWindow,
    previewRetry,
  ]);

  useEffect(() => {
    if (
      !captureItem ||
      !capturePlayback?.needsPreviewWindow ||
      previewRetry < GALLERY_PREVIEW_RETRY_LIMIT
    ) {
      return;
    }
    setFailedIds((current) =>
      current.includes(captureItem.id) ? current : [...current, captureItem.id],
    );
  }, [captureItem, capturePlayback?.needsPreviewWindow, previewRetry]);

  function toggleSelect(
    event: MouseEvent,
    index: number,
    itemId: string,
  ) {
  const extend = event.shiftKey;
  const toggle = event.metaKey || event.ctrlKey;
    if (extend && rangeAnchor.current !== null) {
      const start = Math.min(rangeAnchor.current, index);
      const end = Math.max(rangeAnchor.current, index);
      const rangeIds = items.slice(start, end + 1).map((row) => row.id);
      setSelectedIds((current) => {
        const next = toggle ? new Set(current) : new Set<string>();
        for (const id of rangeIds) {
          next.add(id);
        }
        return next;
      });
      return;
    }
    if (toggle) {
      setSelectedIds((current) => {
        const next = new Set(current);
        if (next.has(itemId)) {
          next.delete(itemId);
        } else {
          next.add(itemId);
        }
        return next;
      });
      rangeAnchor.current = index;
      return;
    }
    setSelectedIds(new Set([itemId]));
    rangeAnchor.current = index;
  }

  function selectAllVisible() {
    setSelectedIds(new Set(items.map((item) => item.id)));
  }

  function clearSelection() {
    setSelectedIds(new Set());
    rangeAnchor.current = null;
  }

  async function bulkFavorite(favorite: boolean) {
    const ids = [...selectedIds];
    if (ids.length === 0) {
      return;
    }
    await run(async () => {
      let snapshot: LibraryCatalog | undefined;
      for (const id of ids) {
        snapshot = await favoriteItem(id, favorite);
      }
      return snapshot;
    });
    clearSelection();
  }

  async function bulkTrash() {
    const ids = [...selectedIds];
    if (ids.length === 0) {
      return;
    }
    await run(async () => {
      let snapshot: LibraryCatalog | undefined;
      for (const id of ids) {
        snapshot = await trashItem(id);
      }
      return snapshot;
    });
    clearSelection();
  }

  async function bulkAddToFolder() {
    const folder = selectedFolder ?? catalog.folders[0];
    if (!folder || selectedIds.size === 0) {
      setError("Select items and open a folder filter, or create a folder first.");
      return;
    }
    await run(async () => {
      let snapshot: LibraryCatalog | undefined;
      for (const id of selectedIds) {
        snapshot = await addItemToFolder(folder.id, id);
      }
      return snapshot;
    });
    setNotice(`Added ${selectedIds.size} item(s) to ${folder.name}. Files were not copied.`);
    clearSelection();
  }

  async function handleCreateFolder() {
    const name = window.prompt(
      selectedFolder ? `Folder inside ${selectedFolder.name}` : "New folder name",
    );
    if (!name) {
      return;
    }
    await run(async () => {
      await createFolder(name, selectedFolder?.id ?? null);
    });
  }

  async function handleRenameFolder(folder: LibraryFolder) {
    const name = window.prompt("Rename folder", folder.name);
    if (!name || name.trim() === folder.name) {
      return;
    }
    await run(async () => {
      await renameFolder(folder.id, name);
    });
  }

  async function handleMoveFolder(folder: LibraryFolder, parentId: string | null) {
    if (!canMoveFolder(folders, folder.id, parentId)) {
      setError("A folder cannot be moved into itself or one of its children.");
      return;
    }
    await run(async () => {
      await moveFolder(folder.id, parentId);
    });
  }

  async function handleDeleteFolder(folder: LibraryFolder) {
    if (
      !window.confirm(
        `Remove folder “${folder.name}”? Media stays on disk. Only the folder membership is deleted.`,
      )
    ) {
      return;
    }
    await run(async () => {
      const next = await deleteFolder(folder.id);
      setFilter((current) => (current === folder.id ? "all" : current));
      return next;
    });
  }

  async function handleAddProjectMedia() {
    if (!projectId) {
      return;
    }
    await run(async () => {
      let next = await indexProjectMedia(projectId);
      if (selectedFolder) {
        const byPath = new Map(next.items.map((item) => [item.sourcePath, item]));
        for (const media of projectMedia) {
          const item = byPath.get(media.originalPath);
          if (item) {
            next = await addItemToFolder(selectedFolder.id, item.id);
          }
        }
      }
      setNotice(
        selectedFolder
          ? `Indexed open project media into ${selectedFolder.name}. Files were not copied.`
          : "Indexed open project media. Files were not copied.",
      );
      return next;
    });
  }

  function handleDropOnFolder(event: DragEvent, targetFolderId: string | null) {
    event.preventDefault();
    setDropTarget(null);
    const payload = readDragPayload(event);
    if (!payload) {
      return;
    }
    const plan = dropActionForPayload(payload, targetFolderId);
    if (plan.action === "reject") {
      setError(plan.reason);
      return;
    }
    if (plan.action === "add-item") {
      const folderId = plan.folderId;
      if (!folderId) {
        setError("Drop a clip onto a folder. Files are not copied.");
        return;
      }
      void run(() => addItemToFolder(folderId, payload.id));
      setNotice("Added to folder. The source file was not copied.");
      return;
    }
    if (!canMoveFolder(folders, payload.id, plan.folderId)) {
      setError("A folder cannot be moved into itself or one of its children.");
      return;
    }
    void run(async () => {
      try {
        await moveFolder(payload.id, plan.folderId);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : String(err));
      }
    });
  }

  return (
    <section className="workspace library-view" data-testid={highlights ? "ai-highlights-view" : "library-view"}>
      <header className="page-head">
        {!highlights && <p className="eyebrow">Library</p>}
        <h1>{highlights ? "AI Highlights" : initialFilter === "recordings" ? "Recordings" : "Media Library"}</h1>
        {!highlights && (
          <p className="lede">
            Browse recordings, saved clips, and finished exports on this PC. Original files stay where they are.
          </p>
        )}
        {highlightCounts.uniqueMoments > 0 ? (
          <p data-testid="library-highlight-counts">
            <span data-testid="library-recommended-count">
              {highlightCounts.recommended} recommended
            </span>
            {" · "}
            <span data-testid="library-review-count">
              {highlightCounts.needsReview} to review
            </span>
          </p>
        ) : null}
      </header>
      {error ? (
        <p className="banner" data-testid="library-error">
          {creatorSafeCreatorMessage(error)}
        </p>
      ) : null}
      {notice ? <p className="notice">{notice}</p> : null}
      <div className="library-toolbar panel">
        <input
          className="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={highlights ? "Search highlights" : "Search titles and paths"}
          aria-label={highlights ? "Search highlights" : "Search library"}
          data-testid="library-search"
        />
        <label>
          Sort
          <select
            value={sort}
            onChange={(event) => setSort(event.target.value as LibrarySort)}
            aria-label="Sort library"
          >
            <option value="date">Date</option>
            <option value="name">Name</option>
          </select>
        </label>
        {highlights ? (
          <label>
            Classification
            <select value={classificationFilter} onChange={(event) => setClassificationFilter(event.target.value)}>
              <option value="">All classifications</option>
              {HIGHLIGHT_CLASSIFICATION_FILTERS.map((label) => (
                <option key={label}>{label}</option>
              ))}
            </select>
          </label>
        ) : <>
        <label>
          View
          <select
            value={filter}
            onChange={(event) => setFilter(event.target.value as LibraryFilter)}
            aria-label="Library filter"
            data-testid="library-filter"
          >
            <option value="all">All media</option>
            <option value="recordings">Recordings</option>
            <option value="favorites">Favorites</option>
            <option value="approved">Approved highlights</option>
            <option value="unfiled">Unfiled</option>
            <option value="trash">Trash</option>
            {ASPECT_FILTERS.map((aspect) => (
              <option key={aspect} value={aspect}>
                {aspect === "horizontal"
                  ? "Horizontal videos"
                  : aspect === "vertical"
                    ? "Vertical videos"
                    : "Square videos"}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="ghost" onClick={selectAllVisible} data-testid="library-select-all">
          Select all
        </button>
        {selectedIds.size > 0 ? (
          <>
            <span className="notice" data-testid="library-selection-count">
              {selectedIds.size} selected
            </span>
            <button type="button" className="ghost" onClick={() => void bulkFavorite(true)}>
              Favorite
            </button>
            <button type="button" className="ghost" onClick={() => void bulkTrash()}>
              Trash
            </button>
            <button type="button" className="ghost" onClick={() => void bulkAddToFolder()}>
              Add to folder
            </button>
            <button type="button" className="ghost" onClick={clearSelection}>
              Clear
            </button>
          </>
        ) : null}
        <button type="button" className="ghost" onClick={() => void handleCreateFolder()}>
          New folder
        </button>
        <button
          type="button"
          className="ghost"
          disabled={!projectId || projectMedia.length === 0}
          onClick={() => void handleAddProjectMedia()}
        >
          Add open project media
        </button>
        </>}
      </div>
      {status === "loading" ? (
        <p className="notice" data-testid="library-loading">
          {highlights ? "Loading highlights…" : "Loading library…"}
        </p>
      ) : null}
      <div className={highlights ? "library-highlights-body" : "library-body"}>
        {!highlights && <aside className="panel library-tree" aria-label="Folders">
          <FolderList
            folders={folders}
            filter={filter}
            dropTarget={dropTarget}
            onSelect={setFilter}
            onRename={(folder) => void handleRenameFolder(folder)}
            onMove={(folder, parentId) => void handleMoveFolder(folder, parentId)}
            onDelete={(folder) => void handleDeleteFolder(folder)}
            onDropTarget={setDropTarget}
            onDropFolder={handleDropOnFolder}
          />
        </aside>}
        <div className="library-main">
          {status === "ready" && items.length === 0 ? (
            <div className="panel empty-destination" data-testid="library-empty">
              <h2>{highlights ? "No highlights to show" : filter === "trash" ? "Trash is empty" : "No media in this folder"}</h2>
              <p className="lede">
                {highlights
                  ? query || classificationFilter ? "Try a different search or classification." : "Process a recording in Capture to see its highlights here."
                  : "Import a video into a project, then index it here. Adding to a folder does not copy the file."}
              </p>
            </div>
          ) : (
            <>
            <ul ref={grid} className="library-grid" data-testid="library-grid">
              {(highlights ? items.map((item) => ({
                key: item.id,
                item,
                horizontal: null,
                vertical: null,
                extras: [],
              })) : clipGroups).slice(offset, offset + pageSize).map((group, index) => {
                const item = group.item;
                return (
                <LibraryCard
                  key={item.id}
                  item={item}
                  clipGroup={highlights ? undefined : group}
                  catalogItems={catalog.items}
                  showEvidence={highlights}
                  sharedStillPath={sharedStillPath}
                  previewOrigin={previewOrigin}
                  dataDir={dataDir}
                  projectMedia={projectMedia}
                  captureEnabled={captureItem?.id === item.id}
                  thumbFailed={failedIds.includes(item.id)}
                  onThumbReady={() =>
                    setCapturedIds((current) =>
                      current.includes(item.id) ? current : [...current, item.id],
                    )
                  }
                  onThumbFailed={() =>
                    setFailedIds((current) =>
                      current.includes(item.id) ? current : [...current, item.id],
                    )
                  }
                  active={preview?.id === item.id}
                  initialSeek={preview?.id === item.id ? preview.seek : undefined}
                  activate={(seek) => setPreview({ id: item.id, seek })}
                  useApprovedRange={filter === "approved"}
                  folders={folders}
                  encounterItemId={
                    catalog.items.find((row) => {
                      if (!row.encounter) {
                        return false;
                      }
                      const parent =
                        item.encounterId?.trim() ||
                        (group.key.startsWith("encounter:")
                          ? group.key.slice("encounter:".length)
                          : "");
                      return Boolean(parent) && row.encounter.id === parent;
                    })?.id ?? null
                  }
                  onOpenEditor={
                    item.encounter && onOpenHighlight
                      ? (version) => run(() => onOpenHighlight(item.id, version))
                      : isLibraryClipFile(item) && onOpenHighlight
                        ? (() => {
                            const parentId =
                              catalog.items.find((row) => {
                                if (!row.encounter) {
                                  return false;
                                }
                                const parent = item.encounterId?.trim() ?? "";
                                return Boolean(parent) && row.encounter.id === parent;
                              })?.id ?? null;
                            return parentId
                              ? (version: string | null) =>
                                  run(() => onOpenHighlight(parentId, version))
                              : undefined;
                          })()
                      : !item.encounter && item.projectId && onOpenProject
                        ? async () => {
                            onOpenProject(item.projectId!);
                          }
                        : undefined
                  }
                  onSaveBounds={(bounds) => run(() => saveHighlightBounds(item.id, bounds))}
                  onFeedback={(action) => run(() => recordHighlightFeedback(item.id, action))}
                  onAddToFolder={(id) => run(() => addItemToFolder(id, item.id))}
                  onExport={(options) => {
                    const parent =
                      item.encounter?.id?.trim() ||
                      item.encounterId?.trim() ||
                      (group.key.startsWith("encounter:")
                        ? group.key.slice("encounter:".length)
                        : "");
                    const encounterId = parent
                      ? catalog.items.find((row) => row.encounter?.id === parent)?.id
                      : null;
                    return run(() =>
                      exportScannerEncounter({
                        ...options,
                        itemId: encounterId ?? item.id,
                      }),
                    );
                  }}
                  selected={selectedIds.has(item.id)}
                  onSelect={(event) => toggleSelect(event, offset + index, item.id)}
                  onRename={() =>
                    void run(async () => {
                      const title = window.prompt("Rename media", item.title);
                      if (!title || title.trim() === item.title) {
                        return;
                      }
                      return renameLibraryItem(item.id, title);
                    })
                  }
                  onFavorite={() =>
                    void run(() => favoriteItem(item.id, !item.favorite))
                  }
                  onTrash={() => void run(() => trashItem(item.id))}
                  onRestore={() => void run(() => restoreItem(item.id))}
                  onRelink={() =>
                    void run(async () => {
                      const path = await pickVideo();
                      if (!path) {
                        return;
                      }
                      return relinkItem(item.id, path);
                    })
                  }
                  onDeleteForever={() => {
                    if (isOriginalLibraryItem(item)) {
                      setError("Original source recordings cannot be permanently deleted.");
                      return;
                    }
                    if (
                      !window.confirm(
                        `Permanently delete “${item.title}”? This only removes generated files after a shared-reference check.`,
                      )
                    ) {
                      return;
                    }
                    void run(() => permanentlyDeleteItem(item.id));
                  }}
                  onCopyPath={() => {
                    void navigator.clipboard?.writeText(item.sourcePath);
                    setNotice(item.sourcePath);
                  }}
                  onOpenFolder={() => {
                    void revealLibraryAsset(item.sourcePath).catch((err: unknown) => {
                      setError(err instanceof Error ? err.message : String(err));
                    });
                  }}
                />
                );
              })}
            </ul>
            {pages > 1 && (
              <nav aria-label="Media pages" className="clip-range-controls">
                <button type="button" className="ghost" disabled={!current} onClick={() => changePage(current - 1)}>Previous</button>
                <span aria-live="polite">{current + 1} / {pages}</span>
                <button type="button" className="ghost" disabled={current + 1 >= pages} onClick={() => changePage(current + 1)}>Next</button>
              </nav>
            )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function FolderList({
  folders,
  filter,
  dropTarget,
  onSelect,
  onRename,
  onMove,
  onDelete,
  onDropTarget,
  onDropFolder,
}: {
  folders: LibraryFolder[];
  filter: LibraryFilter;
  dropTarget: string | null;
  onSelect: (filter: LibraryFilter) => void;
  onRename: (folder: LibraryFolder) => void;
  onMove: (folder: LibraryFolder, parentId: string | null) => void;
  onDelete: (folder: LibraryFolder) => void;
  onDropTarget: (id: string | null) => void;
  onDropFolder: (event: DragEvent, folderId: string | null) => void;
}) {
  const rootId = folderDropTargetId(null);
  return (
    <ul className="folder-list">
      <li>
        <button
          type="button"
          className={[
            filter === "all" ? "active" : "",
            dropTarget === rootId ? "library-drop-target" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          data-testid={rootId}
          data-drop-target={rootId}
          onClick={() => onSelect("all")}
          onDragOver={(event) => {
            event.preventDefault();
            onDropTarget(rootId);
          }}
          onDragLeave={(event) => {
            if (event.currentTarget.contains(event.relatedTarget as Node)) {
              return;
            }
            onDropTarget(null);
          }}
          onDrop={(event) => onDropFolder(event, null)}
        >
          All media
        </button>
      </li>
      <li>
        <button
          type="button"
          className={filter === "unfiled" ? "active" : ""}
          onClick={() => onSelect("unfiled")}
        >
          Unfiled
        </button>
      </li>
      <li>
        <button
          type="button"
          className={filter === "trash" ? "active" : ""}
          onClick={() => onSelect("trash")}
          data-testid="library-trash"
        >
          Trash
        </button>
      </li>
      {childFolders(folders, null).map((folder) => (
        <FolderNode
          key={folder.id}
          folder={folder}
          folders={folders}
          depth={0}
          filter={filter}
          dropTarget={dropTarget}
          onSelect={onSelect}
          onRename={onRename}
          onMove={onMove}
          onDelete={onDelete}
          onDropTarget={onDropTarget}
          onDropFolder={onDropFolder}
        />
      ))}
    </ul>
  );
}

function FolderNode({
  folder,
  folders,
  depth,
  filter,
  dropTarget,
  onSelect,
  onRename,
  onMove,
  onDelete,
  onDropTarget,
  onDropFolder,
}: {
  folder: LibraryFolder;
  folders: LibraryFolder[];
  depth: number;
  filter: LibraryFilter;
  dropTarget: string | null;
  onSelect: (filter: LibraryFilter) => void;
  onRename: (folder: LibraryFolder) => void;
  onMove: (folder: LibraryFolder, parentId: string | null) => void;
  onDelete: (folder: LibraryFolder) => void;
  onDropTarget: (id: string | null) => void;
  onDropFolder: (event: DragEvent, folderId: string | null) => void;
}) {
  const children = childFolders(folders, folder.id);
  const moveTargets = folders.filter((candidate) =>
    canMoveFolder(folders, folder.id, candidate.id),
  );
  const targetId = folderDropTargetId(folder.id);
  const activeDrop = dropTarget === targetId;
  return (
    <li style={{ paddingLeft: depth === 0 ? 0 : 12 }}>
      <div
        className={["folder-row", activeDrop ? "library-drop-target" : ""].filter(Boolean).join(" ")}
        data-testid={targetId}
        data-drop-target={targetId}
        draggable
        onDragStart={(event) => {
          event.dataTransfer.setData(LIBRARY_DRAG_MIME, libraryDragData("folder", folder.id));
          event.dataTransfer.setData("text/plain", libraryDragData("folder", folder.id));
          event.dataTransfer.effectAllowed = "move";
        }}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          onDropTarget(targetId);
        }}
        onDragLeave={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node)) {
            return;
          }
          onDropTarget(null);
        }}
        onDrop={(event) => onDropFolder(event, folder.id)}
        onDragEnd={() => onDropTarget(null)}
      >
        <button
          type="button"
          className={filter === folder.id ? "active" : ""}
          onClick={() => onSelect(folder.id)}
        >
          {folder.name}
        </button>
        <button type="button" className="text-button" onClick={() => onRename(folder)}>
          Rename
        </button>
        <button type="button" className="text-button" onClick={() => onDelete(folder)}>
          Delete
        </button>
      </div>
      {moveTargets.length > 0 || folder.parentId ? (
        <label className="folder-move">
          Move
          <select
            aria-label={`Move ${folder.name}`}
            value={folder.parentId ?? ""}
            onChange={(event) => onMove(folder, event.target.value || null)}
          >
            <option value="">Top level</option>
            {moveTargets.map((target) => (
              <option key={target.id} value={target.id}>
                {target.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {children.length > 0 ? (
        <ul className="folder-list">
          {children.map((child) => (
            <FolderNode
              key={child.id}
              folder={child}
              folders={folders}
              depth={depth + 1}
              filter={filter}
              dropTarget={dropTarget}
              onSelect={onSelect}
              onRename={onRename}
              onMove={onMove}
              onDelete={onDelete}
              onDropTarget={onDropTarget}
              onDropFolder={onDropFolder}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function LibraryCard({
  active, activate, initialSeek,
  onExport,
  item,
  clipGroup,
  catalogItems = [],
  encounterItemId = null,
  showEvidence,
  sharedStillPath = null,
  previewOrigin = "",
  dataDir = "",
  projectMedia = [],
  captureEnabled = false,
  thumbFailed = false,
  onThumbReady,
  onThumbFailed,
  useApprovedRange,
  folders,
  onSaveBounds,
  onOpenEditor,
  onFeedback,
  onAddToFolder,
  selected,
  onSelect,
  onRename,
  onFavorite,
  onTrash,
  onRestore,
  onRelink,
  onDeleteForever,
  onCopyPath,
  onOpenFolder,
}: {
  item: LibraryItem;
  clipGroup?: {
    horizontal: LibraryItem | null;
    vertical: LibraryItem | null;
  };
  catalogItems?: LibraryItem[];
  encounterItemId?: string | null;
  sharedStillPath?: string | null;
  previewOrigin?: string;
  dataDir?: string;
  projectMedia?: MediaAsset[];
  captureEnabled?: boolean;
  thumbFailed?: boolean;
  onThumbReady?: () => void;
  onThumbFailed?: () => void;
  active: boolean;
  activate: (seek?: number) => void;
  initialSeek?: number;
  showEvidence: boolean;
  useApprovedRange: boolean;
  folders: LibraryFolder[];
  onOpenEditor?: (version: string | null) => Promise<unknown>;
  onSaveBounds: (bounds: EncounterBounds | null) => Promise<unknown>;
  onFeedback: (action: string) => Promise<unknown>;
  onAddToFolder: (folderId: string) => Promise<unknown>;
  onExport: (options: Omit<Parameters<typeof exportScannerEncounter>[0], "itemId">) => Promise<unknown>;
  selected: boolean;
  onSelect: (event: MouseEvent) => void;
  onRename: () => void;
  onFavorite: () => void;
  onTrash: () => void;
  onRestore: () => void;
  onRelink: () => void;
  onDeleteForever: () => void;
  onCopyPath: () => void;
  onOpenFolder: () => void;
}) {
  const trashed = Boolean(item.trashedAt);
  const sizeLabel =
    item.width && item.height ? `${item.width}×${item.height}` : item.kind;
  const portrait = item.aspect === "vertical";
  const aspectRatio = portrait ? "9 / 16" : item.aspect === "square" ? "1 / 1" : "16 / 9";
  const heavySource = isHeavyLibraryPreviewSource(item);
  const canPreview = !item.missing && isVideoFile(item.sourcePath) && !heavySource;
  const previewSrc = active && canPreview ? convertFileSrc(item.sourcePath) : "";
  const video = useRef<HTMLVideoElement>(null);
  const [versionId, setVersionId] = useState("");
  const [exporting, setExporting] = useState(false);
  const [layout, setLayout] = useState<"full" | "balanced" | "floating" | "gameplay">(
    () =>
      resolvePortraitLayout({
        requested: null,
        facecam: item.webcamGeometry?.crop,
        geometry: item.webcamGeometry,
      }),
  );
  const [region, setRegion] = useState(item.webcamGeometry?.crop ?? "");
  const [captions, setCaptions] = useState(true);
  const [compositionTick, setCompositionTick] = useState(0);
  const sharedComposition = librarySharedComposition({
    item,
    layout,
    facecam: region.trim() || item.webcamGeometry?.crop || "",
    aspect: "vertical",
  });
  const exportSpec = previewAndRenderSpec(sharedComposition);
  const exportAs = async (orientation: "horizontal" | "vertical") => {
    setExporting(true);
    try {
      const stored = item.webcamGeometry?.crop ?? "";
      const crop = region.trim() || stored;
      const composition = librarySharedComposition({
        item,
        layout,
        facecam: crop,
        aspect: orientation,
      });
      await onExport({
        orientation,
        layout: galleryExportLayout(
          composition.layout,
          orientation,
          composition.facecam,
          item.webcamGeometry,
        ),
        region: composition.facecam,
        captions,
        version: versionId && versionId !== "evidence" ? versionId : null,
        cameraSize: composition.cameraSize,
        cameraX: composition.cameraX,
        cameraY: composition.cameraY,
        placementMode: composition.placementMode,
      });
    }
    finally { setExporting(false); }
  };
  function applyLibraryWebcam(next: FloatingCameraControls) {
    persistLibraryGalleryCamera(item, next, sharedComposition);
    setCompositionTick((value) => value + 1);
  }
  const encounter = item.encounter;
  const holdLibrarySource =
    Boolean(encounter) &&
    layoutNeedsFacecam(sharedComposition.layout) &&
    !reliableWebcamCrop({
      crop: sharedComposition.facecam,
      geometry: item.webcamGeometry,
    });
  const displayTitle = libraryCreatorTitle(item, catalogItems);
  const cardMedia =
    projectMedia.find((media) => media.originalPath === item.sourcePath) ??
    mediaFromLibraryItem(item);
  const cardStartMs = Math.round((encounter?.startSec ?? 0) * 1000);
  const cardEndMs = Math.round((encounter?.endSec ?? 0) * 1000);
  const cardPlayback = encounter
    ? resolveGalleryPlayback({
        media: cardMedia,
        startMs: cardStartMs,
        endMs: cardEndMs,
        previewOrigin,
        dataDir,
      })
    : null;
  const captureSrc =
    cardPlayback &&
    !cardPlayback.needsPreviewWindow &&
    pathWithinDataDir(dataDir, cardPlayback.sourcePath)
      ? videoPlaybackSrc(previewOrigin, cardPlayback.sourcePath)
      : "";
  const fileCaptureSrc =
    !encounter &&
    canPreview &&
    pathWithinDataDir(dataDir, item.sourcePath)
      ? videoPlaybackSrc(previewOrigin, item.sourcePath)
      : "";
  const clipFile = isLibraryClipFile(item);
  const fileLayout = defaultAssemblyLayout({
    layout: portrait ? "gameplay" : "full",
    facecam: "",
  });
  const fileFormats = libraryClipFormats({
    key: item.id,
    item,
    horizontal:
      clipGroup?.horizontal ?? (item.aspect === "horizontal" ? item : null),
    vertical: clipGroup?.vertical ?? (item.aspect === "vertical" ? item : null),
    extras: [],
  });
  const versions = encounter?.editorial?.versions ?? [];
  const playback = resolveClipPlayback(item, {
    versionId: versionId || null,
    useApprovedRange,
  });
  const range = playback.range;
  const [startDraft, setStartDraft] = useState("");
  const [endDraft, setEndDraft] = useState("");
  const [feedback, setFeedback] = useState(item.encounterFeedback ?? "");
  useEffect(() => {
    setStartDraft(range.startSec.toFixed(2));
    setEndDraft(range.endSec.toFixed(2));
  }, [range.startSec, range.endSec]);

  async function saveBounds(bounds: EncounterBounds | null) {
    await onSaveBounds(bounds);
    setVersionId("");
    const player = video.current;
    if (player && Number.isFinite(player.duration)) {
      player.pause();
      player.currentTime = Math.max(0, Math.min(bounds?.startSec ?? encounter?.startSec ?? 0, player.duration));
    }
  }
  return (
    <li
      className={[
        "panel",
        "library-card",
        portrait ? "portrait" : "",
        selected ? "library-card-selected" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-testid={`library-item-${item.id}`}
      draggable={!trashed}
      onClick={onSelect}
      onDragStart={(event) => {
        if (trashed) {
          event.preventDefault();
          return;
        }
        event.dataTransfer.setData(LIBRARY_DRAG_MIME, libraryDragData("item", item.id));
        event.dataTransfer.setData("text/plain", libraryDragData("item", item.id));
        event.dataTransfer.effectAllowed = "move";
      }}
    >
      {(canPreview || encounter) && !active && !item.missing ? (
        <button type="button" className="library-preview library-play" style={{ aspectRatio }}
          aria-label={"Play " + displayTitle}
          onClick={(event) => { event.stopPropagation(); activate(); }}>
          {encounter ? (
            <ClipStillThumb
              stillPath={item.thumbnailPath ?? null}
              sharedStillPath={sharedStillPath}
              captureSrc={captureSrc}
              seekSecs={
                cardPlayback
                  ? gallerySeekCandidatesSec(
                      cardPlayback.range.startSec,
                      cardPlayback.range.endSec,
                    )
                  : []
              }
              rangeStartSec={cardPlayback?.range.startSec}
              rangeEndSec={cardPlayback?.range.endSec}
              layout={sharedComposition}
              cacheKey={galleryThumbnailCacheKey({
                projectId: item.projectId ?? "library",
                momentId: item.id,
                aspect: "vertical",
                startMs: cardStartMs,
                endMs: cardEndMs,
                layout: sharedComposition.layout,
                facecam: sharedComposition.facecam,
              })}
              capture={captureEnabled}
              unavailable={thumbFailed}
              onReady={() => onThumbReady?.()}
              onFailed={() => onThumbFailed?.()}
              testId={`library-thumb-${item.id}`}
            />
          ) : clipFile ? (
            <ClipStillThumb
              stillPath={item.thumbnailPath ?? null}
              captureSrc={item.thumbnailPath ? "" : fileCaptureSrc}
              seekSecs={gallerySeekCandidatesSec(range.startSec, range.endSec)}
              rangeStartSec={range.startSec}
              rangeEndSec={range.endSec}
              layout={fileLayout}
              aspect={portrait ? "vertical" : "horizontal"}
              cacheKey={galleryThumbnailCacheKey({
                projectId: item.projectId ?? "library",
                momentId: item.id,
                aspect: portrait ? "vertical" : "horizontal",
                startMs: Math.round(range.startSec * 1000),
                endMs: Math.round(range.endSec * 1000),
                layout: fileLayout.layout,
                facecam: fileLayout.facecam,
              })}
              capture={Boolean(captureEnabled && !item.thumbnailPath)}
              unavailable={thumbFailed}
              onReady={() => onThumbReady?.()}
              onFailed={() => onThumbFailed?.()}
              testId={`library-thumb-${item.id}`}
            />
          ) : item.thumbnailPath ? (
            <img loading="lazy" decoding="async" src={convertFileSrc(item.thumbnailPath)} alt="" />
          ) : null}
          {encounter ? <span>Play</span> : null}
        </button>
      ) : canPreview ? (
        <div
          className={
            encounter ? "library-composition-preview" : "library-file-preview"
          }
          data-testid={
            encounter ? `library-composition-${item.id}` : `library-file-preview-${item.id}`
          }
          data-composition-tick={compositionTick}
        >
          <ClipRangeVideo
            startPlaying={initialSeek == null}
            initialSeek={initialSeek}
            key={`${item.sourcePath}:${range.startSec}:${range.endSec}:${playback.isSourceView ? "source" : "clip"}`}
            sourcePath={item.sourcePath}
            deferRepair
            ref={video}
            className={
              encounter && !holdLibrarySource
                ? "library-preview results-gallery-source-hidden"
                : encounter
                  ? "library-preview is-contained"
                  : "library-preview"
            }
            style={{ aspectRatio }}
            src={previewSrc}
            poster={item.thumbnailPath ? convertFileSrc(item.thumbnailPath) : undefined}
            muted
            hideControls
            range={range}
            width={item.width ?? undefined}
            height={item.height ?? undefined}
            aria-label={playback.isSourceView ? "Source recording preview" : "Clip preview"}
          />
          {encounter && !holdLibrarySource ? (
            <CompositionCanvas
              sourceRef={video}
              spec={exportSpec}
              interactiveFloating={sharedComposition.layout === "floating"}
              onFloatingCameraChange={applyLibraryWebcam}
            />
          ) : null}
          <ClipRangeControls videoRef={video} range={range} />
        </div>
      ) : heavySource && !item.missing ? (
        <div className="library-preview" style={{ aspectRatio }} data-testid="library-heavy-offline">
          {item.thumbnailPath ? (
            <img loading="lazy" decoding="async" src={convertFileSrc(item.thumbnailPath)} alt="" />
          ) : null}
          <p className="empty">
            Large recording kept offline until a Guard-admitted playback copy exists.
          </p>
        </div>
      ) : null}
      <div className="library-card-head">
        <strong>{displayTitle}</strong>
        {item.missing ? (
          <span className="library-missing" data-testid="library-missing">
            Missing file
          </span>
        ) : null}
      </div>
      {clipFile ? (
        <p data-testid={`library-file-meta-${item.id}`}>
          {formatDuration(item.durationMs ?? playback.durationSec * 1000)}
          {fileFormats.length ? ` · ${fileFormats.join(" · ")}` : ""}
        </p>
      ) : null}
      {encounter && !showEvidence && (
        <div onClick={(event) => event.stopPropagation()} data-testid={`library-clip-${item.id}`}>
          <p>
            {formatDuration((((range ?? encounter).endSec - (range ?? encounter).startSec) * 1000))}
            {" · "}
            {(clipGroup
              ? libraryClipFormats({
                  key: item.id,
                  item,
                  horizontal: clipGroup.horizontal,
                  vertical: clipGroup.vertical,
                  extras: [],
                })
              : libraryClipFormats({
                  key: item.id,
                  item,
                  horizontal: item.aspect === "horizontal" ? item : null,
                  vertical: item.aspect === "vertical" ? item : null,
                  extras: [],
                })
            ).join(" · ")}
          </p>
          <div className="library-card-actions">
            {onOpenEditor && canPreview && !trashed ? (
              <button type="button" className="ghost" onClick={() => void onOpenEditor(null)}>
                Edit again
              </button>
            ) : null}
            <button
              type="button"
              className="ghost"
              disabled={exporting}
              onClick={() => {
                if (libraryFileExists(clipGroup?.horizontal)) {
                  void revealLibraryAsset(clipGroup!.horizontal!.sourcePath);
                  return;
                }
                void exportAs("horizontal");
              }}
            >
              {libraryFileExists(clipGroup?.horizontal) ? "Download horizontal" : "Export horizontal"}
            </button>
            <button
              type="button"
              className="ghost"
              disabled={exporting}
              onClick={() => {
                if (libraryFileExists(clipGroup?.vertical)) {
                  void revealLibraryAsset(clipGroup!.vertical!.sourcePath);
                  return;
                }
                void exportAs("vertical");
              }}
            >
              {libraryFileExists(clipGroup?.vertical) ? "Download vertical" : "Export vertical"}
            </button>
            <button type="button" className="ghost" onClick={onOpenFolder}>
              Open Folder
            </button>
          </div>
        </div>
      )}
      {encounter && showEvidence && (
        <div onClick={(event) => event.stopPropagation()}>
          <p data-testid="highlight-classification">
            <strong>{highlightClassification(encounter)}</strong>
            {" · "}
            {(range ?? encounter).startSec.toFixed(2)}–{(range ?? encounter).endSec.toFixed(2)} s
            {" "}({formatDuration((((range ?? encounter).endSec - (range ?? encounter).startSec) * 1000))})
          </p>
          <p>{encounter.reason}</p>
          {shouldShowWhyWorthClipping(encounter) ? (
            <p className="notice">{encounter.whyWorthClipping}</p>
          ) : null}
          {encounter.editorial?.explanation
            && encounter.editorial.explanation !== encounter.reason
            && !isBoilerplateEditorialExplanation(encounter.editorial.explanation) ? (
            <p className="notice">{encounter.editorial.explanation}</p>
          ) : null}
          {encounter.outcome === "recommended" && encounter.historicalReason ? (
            <p>Original recommendation: {encounter.historicalReason}</p>
          ) : null}
          {highlightClassification(encounter) === "Historical Highlight" ? (
            <p>Saved recommendation from an earlier editorial policy.</p>
          ) : null}
          {onOpenEditor && canPreview && !trashed && (
            <button type="button" className="secondary" onClick={() => void onOpenEditor(versionId && versionId !== "evidence" ? versionId : null)}>Open in editor</button>
          )}
          {showEvidence && !trashed && (
            <>
              <details>
                <summary>Edit highlight boundaries</summary>
                <label>Start (seconds) <input aria-label="Highlight start (seconds)" type="number" min={0} step={0.01}
                  value={startDraft} onChange={(event) => setStartDraft(event.target.value)} /></label>
                <label>End (seconds) <input aria-label="Highlight end (seconds)" type="number" min={0} step={0.01}
                  value={endDraft} onChange={(event) => setEndDraft(event.target.value)} /></label>
                <button type="button" className="ghost" onClick={() => {
                  const start = Math.max(0, Number(startDraft) - 1);
                  setStartDraft(start.toFixed(2));
                }}>Expand start by 1 second</button>
                <button type="button" className="ghost" onClick={() => {
                  const end = Math.min(video.current?.duration || Infinity, Number(endDraft) + 1);
                  setEndDraft(end.toFixed(2));
                }}>Expand end by 1 second</button>
                <button type="button" className="secondary" disabled={!startDraft || !endDraft}
                  onClick={() => void saveBounds({ startSec: Number(startDraft), endSec: Number(endDraft) })}>Save boundaries</button>
                <button type="button" className="ghost" onClick={() => void saveBounds(null)}>Reset boundaries</button>
              </details>
              <details>
                <summary>Creator feedback</summary>
                <select aria-label="Creator feedback" value={feedback} onChange={(event) => setFeedback(event.target.value)}>
                  <option value="">Choose feedback</option>
                  <option value="post-worthy">Post-worthy</option>
                  <option value="starts-too-early">Starts too early</option>
                  <option value="starts-too-late">Starts too late</option>
                  <option value="nothing-interesting">Nothing interesting</option>
                </select>
                <button type="button" className="ghost" disabled={!feedback}
                  onClick={() => void onFeedback(feedback)}>Save feedback</button>
                {item.encounterFeedback && <p role="status">Feedback saved</p>}
              </details>
              {folders.length > 0 && (
                <label>Save to folder
                  <select aria-label="Save highlight to folder" value="" onChange={(event) => {
                    if (event.target.value) void onAddToFolder(event.target.value);
                  }}>
                    <option value="">Choose folder</option>
                    {folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
                  </select>
                </label>
              )}
            </>
          )}
          {showEvidence && (
            <details>
              <summary>Evidence timeline</summary>
              {encounter.evidenceTimeline?.length ? (
                <ol>
                  {encounter.evidenceTimeline.map((point, index) => (
                    <li key={index}>
                      <button type="button" className="ghost" disabled={!canPreview} onClick={() => {
                        setVersionId("evidence");
                        activate(point.atSec);
                        const player = video.current;
                        if (player && Number.isFinite(player.duration)) {
                          player.pause();
                          player.currentTime = Math.min(point.atSec, player.duration);
                        }
                      }}>{point.atSec.toFixed(2)} s</button>
                      <strong>{point.kind}</strong> {point.text}
                    </li>
                  ))}
                </ol>
              ) : <p>No timestamped evidence is saved for this encounter.</p>}
            </details>
          )}
          {canPreview && !trashed && encounter.outcome !== "false-positive" && (
            <div>
              <label>Director layout <select value={layout} onChange={(event) => setLayout(event.target.value as typeof layout)}>
                <option value="floating">Floating Webcam</option>
                <option value="balanced">Balanced Split</option>
                <option value="gameplay">Gameplay Only</option>
                <option value="full">Horizontal Full</option>
              </select></label>
              {layout === "full" && (
                <p className="notice">Horizontal Full / Fit is not a finished vertical clip. Export vertical uses a portrait layout.</p>
              )}
              {layout !== "full" && <label>Facecam region (%) <input value={region} placeholder="x,y,width,height"
                onChange={(event) => setRegion(event.target.value)} /></label>}
              <label><input type="checkbox" checked={captions} onChange={(event) => setCaptions(event.target.checked)} /> Captions</label>
              <button type="button" className="secondary" disabled={exporting} onClick={() => void exportAs("horizontal")}>Export horizontal</button>
              <button type="button" className="secondary" disabled={exporting} onClick={() => void exportAs("vertical")}>Export vertical</button>
            </div>
          )}
          {item.encounterBounds && (
            <button type="button" className="secondary" aria-pressed={!versionId} onClick={() => {
              setVersionId("");
              activate(item.encounterBounds!.startSec);
              const player = video.current;
              if (player && Number.isFinite(player.duration)) {
                player.pause();
                player.currentTime = Math.min(item.encounterBounds!.startSec, player.duration);
              }
            }}>Custom boundaries</button>
          )}
          {versions.map((version) => (
            <button key={version.id} type="button" className="secondary" aria-pressed={version.id === versionId} onClick={() => {
              setVersionId(version.id);
              activate(version.startSec);
              if (video.current && Number.isFinite(video.current.duration)) {
                video.current.pause();
                video.current.currentTime = Math.min(version.startSec, video.current.duration);
              }
            }}>{version.label}</button>
          ))}
        </div>
      )}
      {!encounter &&
      !trashed &&
      (item.kind === "export" || item.kind === "generated" || item.kind === "clip") ? (
        <div
          className="library-card-actions"
          onClick={(event) => event.stopPropagation()}
          data-testid={`library-file-actions-${item.id}`}
        >
          {(["horizontal", "vertical"] as const).map((orientation) => {
            const file =
              orientation === "horizontal"
                ? clipGroup?.horizontal ?? (item.aspect === "horizontal" ? item : null)
                : clipGroup?.vertical ?? (item.aspect === "vertical" ? item : null);
            if (libraryFileExists(file)) {
              return (
                <button
                  key={orientation}
                  type="button"
                  className="ghost"
                  onClick={() => {
                    void revealLibraryAsset(file!.sourcePath).catch(() => undefined);
                  }}
                >
                  {orientation === "horizontal" ? "Download horizontal" : "Download vertical"}
                </button>
              );
            }
            if (!encounterItemId) {
              return null;
            }
            return (
              <button
                key={orientation}
                type="button"
                className="ghost"
                disabled={exporting}
                onClick={() => void exportAs(orientation)}
              >
                {orientation === "horizontal" ? "Export horizontal" : "Export vertical"}
              </button>
            );
          })}
        </div>
      ) : null}
      {!encounter && onOpenEditor && !trashed && !heavySource && (
        <div onClick={(event) => event.stopPropagation()}>
          <button
            type="button"
            className="secondary"
            data-testid="library-open-in-editor"
            onClick={() => void onOpenEditor(null)}
          >
            {clipFile ? "Edit again" : "Open in editor"}
          </button>
        </div>
      )}
      {!encounter && onOpenEditor && !trashed && heavySource && !item.missing ? (
        <p className="notice" data-testid="library-open-heavy-blocked">
          Large original stays offline until a Guard-admitted preview copy exists.
        </p>
      ) : null}
      {showEvidence || !encounter ? (
      <>
      {clipFile ? null : (
      <p className="notice library-recording-name" title={item.sourcePath}>
        {friendlyRecordingName(item.sourcePath)}
      </p>
      )}
      <p className="notice">
        {clipFile ? formatWhen(item.createdAt) : (
          <>
        {sizeLabel}
        {" · "}
        <span data-testid="library-clip-duration">{formatDuration(playback.durationSec * 1000)}</span>
        {playback.isSourceView ? " · source recording" : ""}
        {` · ${formatWhen(item.createdAt)}`}
          </>
        )}
      </p>
      <div className="library-card-actions">
        <button
          type="button"
          className="ghost"
          onClick={(event) => {
            event.stopPropagation();
            onRename();
          }}
        >
          Rename
        </button>
        <button
          type="button"
          className="ghost"
          onClick={(event) => {
            event.stopPropagation();
            onFavorite();
          }}
        >
          {item.favorite ? "Unfavorite" : "Favorite"}
        </button>
        {trashed ? (
          <button
            type="button"
            className="ghost"
            onClick={(event) => {
              event.stopPropagation();
              onRestore();
            }}
          >
            Restore
          </button>
        ) : (
          <button
            type="button"
            className="ghost"
            onClick={(event) => {
              event.stopPropagation();
              onTrash();
            }}
          >
            Trash
          </button>
        )}
        {item.missing ? (
          <button
            type="button"
            className="ghost"
            onClick={(event) => {
              event.stopPropagation();
              onRelink();
            }}
          >
            Relink
          </button>
        ) : (
          <button
            type="button"
            className="ghost"
            onClick={(event) => {
              event.stopPropagation();
              onCopyPath();
            }}
          >
            Copy path
          </button>
        )}
        {!item.missing && !trashed ? (
          <button
            type="button"
            className="ghost"
            data-testid="library-open-folder"
            onClick={(event) => {
              event.stopPropagation();
              onOpenFolder();
            }}
          >
            Open Folder
          </button>
        ) : null}
        {trashed && !isOriginalLibraryItem(item) ? (
          <button
            type="button"
            className="ghost"
            onClick={(event) => {
              event.stopPropagation();
              onDeleteForever();
            }}
          >
            Delete forever
          </button>
        ) : null}
      </div>
      </>
      ) : null}
    </li>
  );
}
