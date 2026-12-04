import { describe, expect, it } from "vitest";
import { reportDuplicateHighlightOrigins, uniqueHighlightItems, uniqueLibraryMediaItems } from "./highlightDedupe";
import type { LibraryItem } from "../types";

function encounter(partial: Partial<LibraryItem> & { id: string; title: string; startSec: number; endSec: number; outcome?: string }): LibraryItem {
  return {
    id: partial.id,
    kind: "encounter",
    title: partial.title,
    sourcePath: partial.sourcePath ?? "E:/media/source.mp4",
    projectId: null,
    mediaId: null,
    width: null,
    height: null,
    durationMs: Math.round((partial.endSec - partial.startSec) * 1000),
    thumbnailPath: null,
    favorite: false,
    trashedAt: null,
    createdAt: "2026-12-03T00:00:00.000Z",
    missing: false,
    aspect: "unknown",
    encounter: {
      id: partial.id.replace(/^encounter:/, ""),
      startSec: partial.startSec,
      endSec: partial.endSec,
      outcome: partial.outcome ?? "recommended",
      reason: "fixture",
      title: partial.title,
      confidence: 0.8,
      editorial: { versions: [] },
    },
    encounterId: null,
    encounterBounds: null,
    encounterFeedback: null,
    encounterDecision: null,
  } as LibraryItem;
}

describe("highlightDedupe", () => {
  it("keeps distinct nearby speech moments and collapses same-title overlaps", () => {
    const items = [
      encounter({ id: "encounter:wide", title: "Wait, what just happened?", startSec: 2.3, endSec: 37 }),
      encounter({ id: "encounter:tight", title: "Wait, what just happened?", startSec: 6.5, endSec: 16.5 }),
      encounter({ id: "encounter:black", title: "Why is it black though?", startSec: 1.5, endSec: 11.5 }),
    ];
    const unique = uniqueHighlightItems(items);
    expect(unique).toHaveLength(2);
    expect(unique.some((item) => /black/i.test(item.title))).toBe(true);
    expect(unique.some((item) => /wait/i.test(item.title))).toBe(true);
    const report = reportDuplicateHighlightOrigins(items);
    expect(report.length).toBeGreaterThanOrEqual(1);
    expect(report[0]?.note).toMatch(/not auto-deleted/i);
  });

  it("library media view keeps canonical encounters and drops duplicate-linked exports from the list", () => {
    const items = [
      encounter({ id: "encounter:wide", title: "Wait, what just happened?", startSec: 2.3, endSec: 37 }),
      encounter({ id: "encounter:tight", title: "Wait, what just happened?", startSec: 6.5, endSec: 16.5 }),
      encounter({ id: "encounter:whole", title: "Why is it black though?", startSec: 0, endSec: 45 }),
      {
        ...encounter({ id: "export:h", title: "horizontal.mp4", startSec: 2.3, endSec: 37 }),
        id: "export:h",
        kind: "export",
        encounter: undefined,
        encounterId: "wide",
      } as LibraryItem,
      {
        ...encounter({ id: "export:dup", title: "horizontal.mp4", startSec: 6.5, endSec: 16.5 }),
        id: "export:dup",
        kind: "export",
        encounter: undefined,
        encounterId: "tight",
      } as LibraryItem,
    ];
    const view = uniqueLibraryMediaItems(items);
    expect(view.some((item) => item.id === "encounter:whole")).toBe(false);
    expect(view.filter((item) => item.encounter)).toHaveLength(1);
    expect(view.some((item) => item.id === "export:h")).toBe(true);
    expect(view.some((item) => item.id === "export:dup")).toBe(false);
  });
});
