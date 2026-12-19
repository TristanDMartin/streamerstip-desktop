import { describe, expect, it } from "vitest";

import {
  activeItems,
  canMoveFolder,
  dropActionForPayload,
  findProjectIdForSource,
  folderDropTargetId,
  libraryDragData,
  LIBRARY_ROOT_DROP_ID,
  matchesLibraryQuery,
  friendlyRecordingName,
  normalizeSourcePath,
  parseLibraryDragData,
  resolveFolderDropTarget,
  sameSourcePath,
  sortLibraryItems,
  uniqueBySourcePath,
  visibleLibraryItems,
} from "./library";
import type { LibraryFolder, LibraryItem, LibraryMembership } from "../types";

function item(partial: Partial<LibraryItem> & Pick<LibraryItem, "id" | "sourcePath">): LibraryItem {
  return {
    kind: "original",
    title: partial.title ?? partial.id,
    projectId: null,
    mediaId: null,
    width: null,
    height: null,
    durationMs: null,
    favorite: false,
    trashedAt: null,
    createdAt: "2026-11-29T00:00:00.000Z",
    missing: false,
    aspect: "unknown",
    ...partial,
  };
}

describe("library helpers", () => {
  it("keeps one catalog row per source path", () => {
    const items = uniqueBySourcePath([
      item({ id: "a", sourcePath: "C:\\Videos\\stream.mp4", title: "first" }),
      item({ id: "b", sourcePath: "C:/Videos/stream.mp4", title: "dup" }),
      item({ id: "c", sourcePath: "/tmp/other.mp4", title: "other" }),
    ]);
    expect(items.map((row) => row.id)).toEqual(["a", "c"]);
    expect(normalizeSourcePath("C:\\Videos\\stream.mp4/")).toBe("C:/Videos/stream.mp4");
  });

  it("reuses an existing project id for the same recording path", () => {
    expect(sameSourcePath("C:\\Videos\\A.mp4", "c:/Videos/A.mp4")).toBe(true);
    const items = [
      item({
        id: "a",
        sourcePath: "C:\\Downloads\\2026-10-15 22-00-21.mp4",
        projectId: "proj_existing",
        kind: "original",
      }),
      item({
        id: "b",
        sourcePath: "C:\\Downloads\\2026-10-15 22-00-21.mp4",
        projectId: null,
        kind: "export",
      }),
      item({
        id: "c",
        sourcePath: "C:\\Downloads\\other.mp4",
        projectId: "proj_other",
        trashedAt: "2026-12-01T00:00:00.000Z",
      }),
    ];
    expect(
      findProjectIdForSource(items, "C:/Downloads/2026-10-15 22-00-21.mp4"),
    ).toBe("proj_existing");
    expect(findProjectIdForSource(items, "C:\\Downloads\\missing.mp4")).toBeNull();
  });

  it("hides trashed items until the trash filter is selected", () => {
    const live = item({ id: "live", sourcePath: "/tmp/live.mp4", title: "Live" });
    const dumped = item({
      id: "dumped",
      sourcePath: "/tmp/dumped.mp4",
      title: "Dumped",
      trashedAt: "2026-11-29T01:00:00.000Z",
    });
    const memberships: LibraryMembership[] = [
      { folderId: "fold_1", itemId: "live" },
    ];
    expect(activeItems([live, dumped]).map((row) => row.id)).toEqual(["live"]);
    expect(visibleLibraryItems([live, dumped], memberships, "all").map((row) => row.id)).toEqual([
      "live",
    ]);
    expect(visibleLibraryItems([live, dumped], memberships, "trash").map((row) => row.id)).toEqual([
      "dumped",
    ]);
    expect(
      visibleLibraryItems([live, dumped], memberships, "fold_1").map((row) => row.id),
    ).toEqual(["live"]);
    expect(visibleLibraryItems([live, dumped], memberships, "unfiled")).toEqual([]);
  });

  it("sorts favorites first, then name or date", () => {
    const older = item({
      id: "older",
      sourcePath: "/tmp/a.mp4",
      title: "Alpha",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    const newer = item({
      id: "newer",
      sourcePath: "/tmp/b.mp4",
      title: "Beta",
      createdAt: "2026-11-01T00:00:00.000Z",
      favorite: true,
    });
    expect(sortLibraryItems([older, newer], "name").map((row) => row.id)).toEqual([
      "newer",
      "older",
    ]);
    expect(sortLibraryItems([older, newer], "date").map((row) => row.id)).toEqual([
      "newer",
      "older",
    ]);
    expect(matchesLibraryQuery(older, "alp")).toBe(true);
    expect(matchesLibraryQuery(older, "nope")).toBe(false);
  });

  it("refuses moving a folder into itself or a child", () => {
    const folders: LibraryFolder[] = [
      { id: "root", parentId: null, name: "Root", createdAt: "2026-11-29T00:00:00.000Z" },
      { id: "child", parentId: "root", name: "Child", createdAt: "2026-11-29T00:00:00.000Z" },
    ];
    expect(canMoveFolder(folders, "root", "child")).toBe(false);
    expect(canMoveFolder(folders, "child", null)).toBe(true);
  });

  it("filters favorites and aspect smart views", () => {
    const starred = item({
      id: "star",
      sourcePath: "/tmp/star.mp4",
      favorite: true,
      aspect: "horizontal",
      width: 1920,
      height: 1080,
    });
    const vertical = item({
      id: "vert",
      sourcePath: "/tmp/vert.mp4",
      aspect: "vertical",
      width: 1080,
      height: 1920,
    });
    const memberships: LibraryMembership[] = [];
    expect(visibleLibraryItems([starred, vertical], memberships, "favorites").map((r) => r.id)).toEqual([
      "star",
    ]);
    expect(visibleLibraryItems([starred, vertical], memberships, "vertical").map((r) => r.id)).toEqual([
      "vert",
    ]);
  });

  it("shows a friendly recording name instead of a technical path", () => {
    expect(
      friendlyRecordingName(
        "E:\\Tippy-Test-Media\\phase32-unseen\\2021-07-07-apex-legends-2x-knockdown-3x-kill-kill-leader.mp4",
      ),
    ).toBe("2021 07 07 apex legends 2x knockdown 3x kill kill leader");
  });

  it("encodes drag payloads and drop-target ids", () => {
    expect(parseLibraryDragData(libraryDragData("item", "lib_1"))).toEqual({
      kind: "item",
      id: "lib_1",
    });
    expect(parseLibraryDragData(libraryDragData("folder", "fold_1"))).toEqual({
      kind: "folder",
      id: "fold_1",
    });
    expect(parseLibraryDragData("nope")).toBeNull();
    expect(folderDropTargetId("fold_1")).toBe("drop-folder-fold_1");
    expect(folderDropTargetId(null)).toBe(LIBRARY_ROOT_DROP_ID);
    expect(resolveFolderDropTarget("drop-folder-fold_1")).toBe("fold_1");
    expect(resolveFolderDropTarget(LIBRARY_ROOT_DROP_ID)).toBeNull();
    expect(
      dropActionForPayload({ kind: "item", id: "lib_1" }, "fold_1"),
    ).toEqual({ action: "add-item", folderId: "fold_1" });
    expect(
      dropActionForPayload({ kind: "folder", id: "fold_1" }, null),
    ).toEqual({ action: "move-folder", folderId: null });
    expect(
      dropActionForPayload({ kind: "folder", id: "fold_1" }, "fold_1").action,
    ).toBe("reject");
    expect(dropActionForPayload({ kind: "item", id: "lib_1" }, null).action).toBe("reject");
  });
});
