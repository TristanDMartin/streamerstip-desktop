import { DragEvent, useCallback, useEffect, useMemo, useState } from "react";

import {
  addItemToFolder,
  createFolder,
  deleteFolder,
  favoriteItem,
  indexProjectMedia,
  listLibrary,
  moveFolder,
  permanentlyDeleteItem,
  pickVideo,
  relinkItem,
  renameFolder,
  restoreItem,
  trashItem,
} from "../api";
import { formatDuration, formatWhen } from "../lib/format";
import {
  canMoveFolder,
  childFolders,
  dropActionForPayload,
  folderDropTargetId,
  isOriginalLibraryItem,
  libraryDragData,
  LIBRARY_DRAG_MIME,
  matchesLibraryQuery,
  parseLibraryDragData,
  sortLibraryItems,
  visibleLibraryItems,
  type LibraryFilter,
  type LibrarySort,
} from "../lib/library";
import type { LibraryCatalog, LibraryFolder, LibraryItem, MediaAsset } from "../types";

const EMPTY: LibraryCatalog = { folders: [], items: [], memberships: [] };

interface LibraryViewProps {
  projectId?: string | null;
  projectMedia?: MediaAsset[];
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

export function LibraryView({ projectId, projectMedia = [] }: LibraryViewProps) {
  const [catalog, setCatalog] = useState<LibraryCatalog>(EMPTY);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<LibrarySort>("date");
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [notice, setNotice] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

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
    const matched = visible.filter((item) => matchesLibraryQuery(item, query));
    return sortLibraryItems(matched, sort);
  }, [catalog.items, catalog.memberships, filter, query, sort]);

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
    <section className="workspace library-view" data-testid="library-view">
      <header className="page-head">
        <p className="eyebrow">Library</p>
        <h1>Media library</h1>
        <p className="lede">
          Folders are labels. Original recordings stay where they are. Trash is recoverable.
        </p>
      </header>
      {error ? (
        <p className="banner" data-testid="library-error">
          {error}
        </p>
      ) : null}
      {notice ? <p className="notice">{notice}</p> : null}
      <div className="library-toolbar panel">
        <input
          className="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search titles and paths"
          aria-label="Search library"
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
      </div>
      {status === "loading" ? (
        <p className="notice" data-testid="library-loading">
          Loading library…
        </p>
      ) : null}
      <div className="library-body">
        <aside className="panel library-tree" aria-label="Folders">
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
        </aside>
        <div className="library-main">
          {status === "ready" && items.length === 0 ? (
            <div className="panel empty-destination" data-testid="library-empty">
              <p className="eyebrow">Empty</p>
              <h2>{filter === "trash" ? "Trash is empty" : "No media in this folder"}</h2>
              <p className="lede">
                Import a video into a project, then index it here. Adding to a folder does not copy
                the file.
              </p>
            </div>
          ) : (
            <ul className="library-grid" data-testid="library-grid">
              {items.map((item) => (
                <LibraryCard
                  key={item.id}
                  item={item}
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
                />
              ))}
            </ul>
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
  item,
  onFavorite,
  onTrash,
  onRestore,
  onRelink,
  onDeleteForever,
  onCopyPath,
}: {
  item: LibraryItem;
  onFavorite: () => void;
  onTrash: () => void;
  onRestore: () => void;
  onRelink: () => void;
  onDeleteForever: () => void;
  onCopyPath: () => void;
}) {
  const trashed = Boolean(item.trashedAt);
  const sizeLabel =
    item.width && item.height ? `${item.width}×${item.height}` : item.kind;
  return (
    <li
      className="panel library-card"
      data-testid={`library-item-${item.id}`}
      draggable={!trashed}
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
      <div className="library-card-head">
        <strong>{item.title}</strong>
        {item.missing ? (
          <span className="library-missing" data-testid="library-missing">
            Missing file
          </span>
        ) : null}
      </div>
      <p className="notice library-path" title={item.sourcePath}>
        {item.sourcePath}
      </p>
      <p className="notice">
        {sizeLabel}
        {item.durationMs ? ` · ${formatDuration(item.durationMs)}` : ""}
        {` · ${formatWhen(item.createdAt)}`}
      </p>
      <div className="library-card-actions">
        <button type="button" className="ghost" onClick={onFavorite}>
          {item.favorite ? "Unfavorite" : "Favorite"}
        </button>
        {trashed ? (
          <button type="button" className="ghost" onClick={onRestore}>
            Restore
          </button>
        ) : (
          <button type="button" className="ghost" onClick={onTrash}>
            Trash
          </button>
        )}
        {item.missing ? (
          <button type="button" className="ghost" onClick={onRelink}>
            Relink
          </button>
        ) : (
          <button type="button" className="ghost" onClick={onCopyPath}>
            Copy path
          </button>
        )}
        {trashed ? (
          <button type="button" className="ghost" onClick={onDeleteForever}>
            Delete forever
          </button>
        ) : null}
      </div>
    </li>
  );
}
