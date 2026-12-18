import { describe, expect, it } from "vitest";

import {
  creatorProjectName,
  homeHighlightCounts,
  isHighlightPreviewProject,
  recentHomeClips,
  visibleCreatorProjects,
} from "./creatorProjects";
import type { LibraryItem, ProjectCard } from "../types";

const project = (name: string, projectId = name): ProjectCard => ({
  projectId,
  name,
  updatedAt: "2026-12-18T00:00:00.000Z",
  mediaCount: 1,
  error: null,
});

function encounter(
  id: string,
  outcome: "recommended" | "needs-review",
  startSec: number,
): LibraryItem {
  return {
    id: `encounter:${id}`,
    kind: "encounter",
    title: id,
    sourcePath: "/tmp/longform.mp4",
    projectId: "proj_main",
    mediaId: "media_1",
    width: null,
    height: null,
    durationMs: 10000,
    favorite: false,
    trashedAt: null,
    createdAt: "2026-12-18T00:00:00.000Z",
    missing: false,
    encounter: {
      id,
      startSec,
      endSec: startSec + 10,
      outcome,
      reason: "fixture",
    },
  };
}

describe("creator projects", () => {
  it("hides preview-open encounter projects from Home and Projects", () => {
    expect(isHighlightPreviewProject("Encounter at 164.0s")).toBe(true);
    expect(isHighlightPreviewProject("longform-30min")).toBe(false);
    expect(
      visibleCreatorProjects([
        project("longform-30min"),
        project("Encounter at 164.0s", "p2"),
        project("Encounter at 164.0s", "p3"),
      ]).map((item) => item.projectId),
    ).toEqual(["longform-30min"]);
    expect(creatorProjectName(project("Encounter at 7.0s"))).toBe("Recording");
  });

  it("counts recommended and needs review separately", () => {
    const counts = homeHighlightCounts([
      encounter("a", "recommended", 1),
      encounter("b", "needs-review", 20),
      encounter("c", "needs-review", 40),
    ]);
    expect(counts.recommended).toBe(1);
    expect(counts.needsReview).toBe(2);
    expect(counts.uniqueMoments).toBe(3);
    expect(recentHomeClips([
      encounter("a", "recommended", 1),
      encounter("b", "needs-review", 20),
    ]).map((item) => item.id)).toEqual(["encounter:a"]);
  });
});
