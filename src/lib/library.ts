import type { LibraryFolder, LibraryItem, LibraryMembership } from "../types";

export type LibrarySort = "name" | "date";
export type LibraryFilter =
  | "all"
  | "unfiled"
  | "trash"
  | "favorites"
  | "horizontal"
  | "vertical"
  | "square"
  | string;

export const ASPECT_FILTERS = ["horizontal", "vertical", "square"] as const;

export function isVideoFile(path: string): boolean {
  return /\.(mp4|mov|mkv|webm|m4v)$/i.test(path.trim());
}

export function itemAspect(item: LibraryItem): string {
  return item.aspect ?? "unknown";
}

export function normalizeSourcePath(path: string): string {
  return path.trim().replace(/\\/g, "/").replace(/\/+$/, "");
}

export function sameSourcePath(left: string, right: string): boolean {
  return normalizeSourcePath(left).toLowerCase() === normalizeSourcePath(right).toLowerCase();
}

export function friendlyRecordingName(sourcePath: string): string {
  const base = normalizeSourcePath(sourcePath).split("/").pop() ?? sourcePath.trim();
  const withoutExtension = base.replace(/\.[^.]+$/, "");
  const friendly = withoutExtension.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  return friendly || base || sourcePath.trim();
}

/** Prefer an existing original library row's project over creating a New Project. */
export function findProjectIdForSource(
  items: LibraryItem[],
  sourcePath: string,
): string | null {
  const live = activeItems(items);
  for (const item of live) {
    if (item.kind !== "original") {
      continue;
    }
    if (!item.projectId) {
      continue;
    }
    if (sameSourcePath(item.sourcePath, sourcePath)) {
      return item.projectId;
    }
  }
  return null;
}

export function uniqueBySourcePath(items: LibraryItem[]): LibraryItem[] {
  const seen = new Set<string>();
  const unique: LibraryItem[] = [];
  for (const item of items) {
    const key = normalizeSourcePath(item.sourcePath);
    if (!key || seen.has(key)) {
      continue;
    }
    seen.add(key);
    unique.push(item);
  }
  return unique;
}

export function activeItems(items: LibraryItem[]): LibraryItem[] {
  return items.filter((item) => !item.trashedAt);
}

export function trashedItems(items: LibraryItem[]): LibraryItem[] {
  return items.filter((item) => Boolean(item.trashedAt));
}

export function itemIdsInFolder(
  memberships: LibraryMembership[],
  folderId: string,
): Set<string> {
  return new Set(
    memberships
      .filter((membership) => membership.folderId === folderId)
      .map((membership) => membership.itemId),
  );
}

export function filedItemIds(memberships: LibraryMembership[]): Set<string> {
  return new Set(memberships.map((membership) => membership.itemId));
}

export function visibleLibraryItems(
  items: LibraryItem[],
  memberships: LibraryMembership[],
  filter: LibraryFilter,
): LibraryItem[] {
  if (filter === "trash") {
    return trashedItems(items);
  }
  const live = activeItems(items);
  if (filter === "approved") {
    const approvedParents = new Set(
      live
        .filter((item) => item.encounterDecision?.decision === "approved")
        .map((item) => item.encounter?.id?.trim() || item.encounterId?.trim() || "")
        .filter(Boolean),
    );
    return live.filter((item) => {
      if (item.encounterDecision?.decision === "approved") {
        return true;
      }
      const parent = item.encounterId?.trim() ?? "";
      return Boolean(parent) && approvedParents.has(parent);
    });
  }
  if (filter === "recordings") return live.filter((item) => item.kind === "original");
  if (filter === "favorites") {
    return live.filter((item) => item.favorite);
  }
  if (filter === "horizontal" || filter === "vertical" || filter === "square") {
    return live.filter((item) => itemAspect(item) === filter);
  }
  if (filter === "all") {
    return live;
  }
  if (filter === "unfiled") {
    const filed = filedItemIds(memberships);
    return live.filter((item) => !filed.has(item.id));
  }
  const inFolder = itemIdsInFolder(memberships, filter);
  return live.filter((item) => inFolder.has(item.id));
}

export function sortLibraryItems(
  items: LibraryItem[],
  sort: LibrarySort,
): LibraryItem[] {
  const copy = [...items];
  copy.sort((left, right) => {
    if (left.favorite !== right.favorite) {
      return left.favorite ? -1 : 1;
    }
    if (sort === "name") {
      return left.title.localeCompare(right.title) || left.id.localeCompare(right.id);
    }
    return right.createdAt.localeCompare(left.createdAt) || left.id.localeCompare(right.id);
  });
  return copy;
}

export function matchesLibraryQuery(item: LibraryItem, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return true;
  }
  return (
    item.title.toLowerCase().includes(needle) ||
    item.sourcePath.toLowerCase().includes(needle) ||
    item.kind.toLowerCase().includes(needle)
  );
}

export function childFolders(
  folders: LibraryFolder[],
  parentId: string | null,
): LibraryFolder[] {
  return folders
    .filter((folder) => (folder.parentId ?? null) === parentId)
    .sort((left, right) => left.name.localeCompare(right.name));
}

export function folderAncestors(
  folders: LibraryFolder[],
  folderId: string,
): string[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const chain: string[] = [];
  let current = byId.get(folderId);
  let guard = 0;
  while (current && guard < folders.length + 2) {
    chain.push(current.id);
    current = current.parentId ? byId.get(current.parentId) : undefined;
    guard += 1;
  }
  return chain;
}

export function canMoveFolder(
  folders: LibraryFolder[],
  folderId: string,
  parentId: string | null,
): boolean {
  if (!parentId) {
    return true;
  }
  if (parentId === folderId) {
    return false;
  }
  return !folderAncestors(folders, parentId).includes(folderId);
}

export function isOriginalLibraryItem(item: LibraryItem): boolean {
  return item.kind === "original" || item.kind === "encounter";
}

export function isMediaLibraryFile(item: LibraryItem): boolean {
  return item.kind !== "encounter";
}

export const LIBRARY_DRAG_MIME = "application/x-tippy-library";
export const LIBRARY_ROOT_DROP_ID = "drop-folder-root";

export type LibraryDragKind = "item" | "folder";

export interface LibraryDragPayload {
  kind: LibraryDragKind;
  id: string;
}

export function libraryDragData(kind: LibraryDragKind, id: string): string {
  return `${kind}:${id}`;
}

export function parseLibraryDragData(raw: string | null | undefined): LibraryDragPayload | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.startsWith("item:")) {
    const id = trimmed.slice("item:".length);
    return id ? { kind: "item", id } : null;
  }
  if (trimmed.startsWith("folder:")) {
    const id = trimmed.slice("folder:".length);
    return id ? { kind: "folder", id } : null;
  }
  return null;
}

export function folderDropTargetId(folderId: string | null): string {
  return folderId ? `drop-folder-${folderId}` : LIBRARY_ROOT_DROP_ID;
}

export function resolveFolderDropTarget(targetId: string | null | undefined): string | null | undefined {
  if (!targetId) {
    return undefined;
  }
  if (targetId === LIBRARY_ROOT_DROP_ID) {
    return null;
  }
  if (targetId.startsWith("drop-folder-")) {
    const id = targetId.slice("drop-folder-".length);
    return id || undefined;
  }
  return undefined;
}

export function dropActionForPayload(
  payload: LibraryDragPayload,
  targetFolderId: string | null,
): { action: "add-item" | "move-folder"; folderId: string | null } | { action: "reject"; reason: string } {
  if (payload.kind === "item") {
    if (!targetFolderId) {
      return { action: "reject", reason: "Drop a clip onto a folder. Files are not copied." };
    }
    return { action: "add-item", folderId: targetFolderId };
  }
  if (targetFolderId === payload.id) {
    return { action: "reject", reason: "A folder cannot be moved into itself or one of its children." };
  }
  return { action: "move-folder", folderId: targetFolderId };
}
