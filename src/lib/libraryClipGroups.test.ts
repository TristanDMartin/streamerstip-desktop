import { describe, expect, it } from "vitest";

import {
  groupLibraryClips,
  isLibraryClipFile,
  libraryClipFormats,
} from "./libraryClipGroups";
import type { LibraryItem } from "../types";

function item(partial: Partial<LibraryItem> & Pick<LibraryItem, "id" | "kind" | "title">): LibraryItem {
  return {
    sourcePath: "/tmp/clip.mp4",
    projectId: "proj",
    mediaId: "media_1",
    width: null,
    height: null,
    durationMs: 8000,
    favorite: false,
    trashedAt: null,
    createdAt: "2026-12-18T00:00:00.000Z",
    missing: false,
    ...partial,
  };
}

describe("library clip groups", () => {
  it("groups horizontal and vertical exports under the same clip", () => {
    const groups = groupLibraryClips([
      item({
        id: "encounter:one",
        kind: "encounter",
        title: "Clutch finish",
        encounter: {
          id: "one",
          startSec: 10,
          endSec: 18,
          outcome: "recommended",
          reason: "fixture",
        },
      }),
      item({
        id: "export:h",
        kind: "export",
        title: "horizontal.mp4",
        encounterId: "one",
        aspect: "horizontal",
        width: 1920,
        height: 1080,
      }),
      item({
        id: "export:v",
        kind: "export",
        title: "vertical.mp4",
        encounterId: "one",
        aspect: "vertical",
        width: 1080,
        height: 1920,
      }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.horizontal?.id).toBe("export:h");
    expect(groups[0]?.vertical?.id).toBe("export:v");
    expect(libraryClipFormats(groups[0]!)).toEqual(["Horizontal", "Vertical"]);
  });

  it("groups generated files without inventing a missing format", () => {
    const groups = groupLibraryClips([
      item({
        id: "export:only-vertical",
        kind: "export",
        title: "vertical.mp4",
        encounterId: "saved-clip",
        aspect: "vertical",
        width: 1080,
        height: 1920,
      }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.vertical?.id).toBe("export:only-vertical");
    expect(libraryClipFormats(groups[0]!)).toEqual(["Vertical"]);
  });

  it("treats generated outputs as clip files", () => {
    expect(isLibraryClipFile(item({ id: "export:v", kind: "export", title: "vertical.mp4" }))).toBe(
      true,
    );
    expect(
      isLibraryClipFile(item({ id: "original:1", kind: "original", title: "source.mp4" })),
    ).toBe(false);
  });
});
