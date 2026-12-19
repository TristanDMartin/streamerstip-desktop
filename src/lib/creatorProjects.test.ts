import { describe, expect, it } from "vitest";

import {
  creatorClipTitle,
  creatorProjectName,
  homeHighlightCounts,
  homeHighlightCountsFromProject,
  isHighlightPreviewProject,
  libraryCreatorTitle,
  recentHomeClips,
  visibleCreatorProjects,
} from "./creatorProjects";
import type { LibraryItem, Moment, Project, ProjectCard } from "../types";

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

  it("uses creator titles instead of eligibility sentences", () => {
    expect(
      creatorClipTitle({
        quote: "A significant visual change is eligible without speech.",
        explanation: "A significant visual change is eligible without speech.",
        startMs: 164000,
      }),
    ).toBe("Clip at 2:44");
    expect(
      creatorClipTitle({
        title: "Encounter at 164.0s",
        description: "The door opens",
        startMs: 164000,
      }),
    ).toBe("The door opens");
    expect(
      creatorClipTitle({
        quote: "A significant visual change is eligible without speech.",
        transcript: "wait what just happened",
        startMs: 164000,
      }),
    ).toBe("wait what just happened");
    expect(
      creatorClipTitle({
        title:
          "The observation did not establish a built-in HUD event or supply enough corroborated typed evidence for another category.",
        startMs: 41_000,
      }),
    ).toBe("Clip at 0:41");
    expect(
      creatorClipTitle({
        quote: "Unexpected visual beat",
        explanation: "A significant visual change is eligible without speech.",
        startMs: 4500,
      }),
    ).toBe("Clip at 0:05");
    expect(
      creatorClipTitle({
        quote: "Visual beat under review",
        startMs: 11_000,
      }),
    ).toBe("Clip at 0:11");
    expect(
      creatorClipTitle({
        quote: "Door opens",
        startMs: 164_000,
      }),
    ).toBe("Door opens");
    expect(
      creatorClipTitle({
        quote:
          "Visual shift with nearby reaction: Yo teammates go to there's like two more I just don't know what of I was weird",
        startMs: 12_000,
      }),
    ).toBe("Clip at 0:12");
    expect(
      creatorClipTitle({
        quote:
          "Yo teammates go to there's like two more I just don't know what of I was weird There's heavy in this building pick it up inside Addie used to run it with you again",
        startMs: 0,
      }),
    ).toBe("Clip at 0:00");
    expect(
      libraryCreatorTitle(
        {
          id: "export:saved-vertical",
          kind: "export",
          title: "saved-vertical.mp4",
          sourcePath: "/tmp/saved-vertical.mp4",
          projectId: "proj_main",
          mediaId: "media_1",
          width: 1080,
          height: 1920,
          durationMs: 4000,
          favorite: false,
          trashedAt: null,
          createdAt: "2026-12-18T00:00:00.000Z",
          missing: false,
          encounterId: "saved-clip",
        },
        [
          {
            ...encounter("saved-clip", "recommended", 10),
            title: "Door slam",
            encounter: {
              id: "saved-clip",
              startSec: 10,
              endSec: 14,
              outcome: "recommended",
              reason: "Saved",
              description: "The door slams",
            },
          },
        ],
      ),
    ).toBe("Door slam");
    expect(
      libraryCreatorTitle({
        ...encounter("fight-c", "recommended", 69),
        title: "Unexpected visual beat",
        encounter: {
          id: "fight-c",
          startSec: 69,
          endSec: 77.5,
          outcome: "recommended",
          reason: "Saved",
          title: "Fight ending in an achievement banner",
          description: "The banner stays up",
        },
      }),
    ).toBe("Fight ending in an achievement banner");
  });

  it("counts Home highlights from the same gallery cards as Highlights", () => {
    const project = {
      schemaVersion: 1,
      projectId: "proj_counts",
      name: "longform-30min",
      ownerId: "owner",
      createdAt: "2026-12-18T00:00:00.000Z",
      updatedAt: "2026-12-18T00:00:00.000Z",
      media: [],
      sequences: [],
      transcript: { mediaId: "media_1", segments: [] },
      moments: [
        moment("enc_a", "Recommended", 1000),
        moment("enc_b", "Needs Review", 20000),
        moment("enc_c", "Needs Review", 40000),
      ],
      jobs: [],
      actions: [],
      exports: [],
      brandProfile: {},
      tippyContext: { privacyMode: "local_first", versions: [] },
    } as Project;
    expect(homeHighlightCountsFromProject(project)).toEqual({
      recommended: 1,
      needsReview: 2,
      uniqueMoments: 3,
    });
    expect(
      homeHighlightCounts([
        encounter("a", "recommended", 1),
        encounter("b", "needs-review", 20),
      ]).needsReview,
    ).toBe(1);
  });
});

function moment(
  momentId: string,
  category: string,
  startMs: number,
): Moment {
  return {
    momentId,
    mediaId: "media_1",
    startMs,
    endMs: startMs + 8000,
    usableMs: 8000,
    category,
    quote: "A significant visual change is eligible without speech.",
    explanation: "A significant visual change is eligible without speech.",
    previewPath: null,
    scores: {
      hookStrength: 0.8,
      emotion: 0.7,
      clarity: 0.8,
      payoff: 0.8,
      pacing: 0.5,
      standaloneContext: 0.7,
    },
  };
}
