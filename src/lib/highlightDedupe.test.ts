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

function needsReview(
  partial: Partial<LibraryItem> & {
    id: string;
    title: string;
    startSec: number;
    endSec: number;
    description?: string;
    confidence?: number;
  },
): LibraryItem {
  const item = encounter({ ...partial, outcome: "needs-review" });
  item.encounter = {
    ...item.encounter!,
    description: partial.description,
    confidence: partial.confidence ?? 0.5,
  };
  return item;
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

  it("DF-86c: collapses nested SigLIP inside speech and title-anchored adjacent speech", () => {
    const items = [
      needsReview({
        id: "encounter:sarcophagus-speech",
        title: "Lighting contrast in the scene",
        startSec: 38.5,
        endSec: 58.5,
        description: "That is crazy how dark this is. Compared to just turn around. okay.",
        confidence: 0.5,
      }),
      needsReview({
        id: "encounter:siglip-nested",
        title: "Encounter at 39.5s",
        startSec: 39.5,
        endSec: 52.5,
        description: "A sacred sarcophagus is revealed in a dark, ancient chamber.",
        confidence: 0.4,
      }),
      needsReview({
        id: "encounter:black-wait",
        title: "Why is it black though?",
        startSec: 58.5,
        endSec: 78.5,
        description: "Why is it black though? Wait, what just happened? Wasn't that a door?",
        confidence: 0.55,
      }),
      needsReview({
        id: "encounter:door-speech",
        title: "Wasn't that a door?",
        startSec: 73.5,
        endSec: 93.5,
        description:
          "Wait, what just happened? Wasn't that a door? Yo, the good old days, with the legend of Zelda, we've been all rolling into these shits and throwing them around.",
        confidence: 0.5,
      }),
      needsReview({
        id: "encounter:flashlight",
        title: "Open that door over there.",
        startSec: 86.5,
        endSec: 106.5,
        description:
          "Visual shift with nearby reaction: Yo, the good old days, with the legend of Zelda, we've been all rolling into these shits and throwing them around.",
        confidence: 0.76,
      }),
    ];
    const unique = uniqueHighlightItems(items);
    expect(unique.map((item) => item.id)).toEqual([
      "encounter:sarcophagus-speech",
      "encounter:black-wait",
      "encounter:flashlight",
    ]);
    expect(unique.some((item) => item.id === "encounter:siglip-nested")).toBe(false);
    expect(unique.some((item) => item.id === "encounter:door-speech")).toBe(false);
  });

  it("keeps overlapping library cards when ordered frames conflict", () => {
    const left = encounter({
      id: "encounter:kill-mid",
      title: "Nice shot",
      startSec: 40,
      endSec: 50,
    });
    const right = encounter({
      id: "encounter:kill-long",
      title: "Nice shot",
      startSec: 41,
      endSec: 51,
    });
    left.encounter = {
      ...left.encounter!,
      evidenceTimeline: [
        { atSec: 40, kind: "frame", text: "dust-mid" },
        { atSec: 44, kind: "frame", text: "peek-left" },
        { atSec: 48, kind: "frame", text: "kill-one" },
      ],
    };
    right.encounter = {
      ...right.encounter!,
      evidenceTimeline: [
        { atSec: 41, kind: "frame", text: "dust-mid" },
        { atSec: 45, kind: "frame", text: "hold-long" },
        { atSec: 49, kind: "frame", text: "kill-two" },
      ],
    };
    expect(uniqueHighlightItems([left, right]).map((item) => item.id).sort()).toEqual([
      "encounter:kill-long",
      "encounter:kill-mid",
    ]);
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
    expect(view.some((item) => item.id === "export:dup")).toBe(true);
    expect(view.find((item) => item.id === "export:dup")?.encounterId).toBe("wide");
  });

  it("canonicalizes a thousand distinct library moments without a quadratic stall", () => {
    const items = Array.from({ length: 1000 }, (_, n) =>
      encounter({
        id: "encounter:" + n,
        title: "Moment " + n,
        startSec: n * 20,
        endSec: n * 20 + 5,
        outcome: "needs-review",
      }),
    );
    const started = performance.now();
    const unique = uniqueLibraryMediaItems(items);
    const reports = reportDuplicateHighlightOrigins(items);
    const elapsed = performance.now() - started;
    expect(unique.filter((item) => item.encounter)).toHaveLength(1000);
    expect(reports).toHaveLength(0);
    expect(elapsed).toBeLessThan(1500);
  });
});
