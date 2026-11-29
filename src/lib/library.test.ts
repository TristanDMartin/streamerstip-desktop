import { describe, expect, it } from "vitest";

import {
  activeItems,
  canMoveFolder,
  matchesLibraryQuery,
  normalizeSourcePath,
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
});
