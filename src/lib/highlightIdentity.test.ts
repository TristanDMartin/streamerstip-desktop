import { describe, expect, it } from "vitest";

import type { LibraryItem, Moment, Project } from "../types";
import {
  applyCanonicalMediaContract,
  uniqueHighlightItems,
  uniqueLibraryMediaItems,
} from "./highlightDedupe";
import {
  alignLibraryItemsToProjectHighlights,
  consolidateHighlightCandidates,
  consolidateProjectMoments,
  matchHighlightIdentity,
  momentsNeedingDeepEvidence,
  visualConflict,
  selectStrongestRepresentative,
  type HighlightIdentityCandidate,
} from "./highlightIdentity";
import { galleryThumbnailCacheKey } from "./galleryThumbnails";
import {
  clearRangeEvidenceCache,
  rangeEvidenceKey,
  writeRangeEvidence,
} from "./highlightFrameEvidence";
import {
  applyGalleryDecision,
  galleryCardsFromProject,
  persistGalleryEdit,
  readGalleryState,
} from "./resultsGallery";
import { homeHighlightCounts, homeHighlightCountsFromProject } from "./creatorProjects";
import { groupLibraryClips } from "./libraryClipGroups";

const SCORES = {
  hookStrength: 0.5,
  emotion: 0.5,
  clarity: 0.5,
  payoff: 0.5,
  pacing: 0.5,
  standaloneContext: 0.5,
};

function candidate(
  partial: Partial<HighlightIdentityCandidate> & Pick<HighlightIdentityCandidate, "id" | "startMs" | "endMs">,
): HighlightIdentityCandidate {
  return {
    mediaId: "media_1",
    sourcePath: "E:/media/source.mp4",
    title: "Door opens",
    quote: "Door opens",
    transcript: "the door opens",
    outcome: "recommended",
    confidence: 0.7,
    scores: SCORES,
    ...partial,
  };
}

function moment(
  partial: Partial<Moment> & Pick<Moment, "momentId">,
): Moment {
  return {
    mediaId: "media_1",
    startMs: 164000,
    endMs: 174000,
    usableMs: 10000,
    category: "Recommended",
    quote: "Door opens",
    explanation: "The door opens after the wait",
    previewPath: "/stills/door.jpg",
    scores: { ...SCORES, hookStrength: 0.6, payoff: 0.6 },
    ...partial,
  };
}

function project(moments: Moment[], transcriptText = "the door opens"): Project {
  return {
    schemaVersion: 1,
    projectId: "proj_identity",
    name: "longform-30min",
    ownerId: "owner",
    createdAt: "2026-12-18T00:00:00.000Z",
    updatedAt: "2026-12-18T00:00:00.000Z",
    media: [
      {
        mediaId: "media_1",
        originalPath: "E:/media/source.mp4",
        fileName: "source.mp4",
        proxyPath: null,
        audioPath: null,
        thumbnailPath: "/stills/recording.jpg",
        previewPath: null,
        waveform: [],
        probe: {
          durationMs: 1_800_000,
          width: 1920,
          height: 1080,
          frameRate: 60,
          videoCodec: "h264",
          audioCodec: "aac",
          sizeBytes: 12_000_000,
        },
        importedAt: "2026-12-18T00:00:00.000Z",
        sourceBytes: 12_000_000,
        scenes: [],
        silences: [],
      },
    ],
    sequences: [],
    transcript: {
      mediaId: "media_1",
      segments: moments.map((item, index) => ({
        segmentId: `s${index}`,
        startMs: item.startMs,
        endMs: item.endMs,
        text: transcriptText,
        speaker: null,
        profanity: false,
      })),
    },
    moments,
    jobs: [],
    actions: [],
    exports: [],
    brandProfile: {},
    tippyContext: { privacyMode: "local_first", versions: [] },
  };
}

function encounter(
  id: string,
  startSec: number,
  endSec: number,
  title: string,
  extras: Partial<LibraryItem> = {},
): LibraryItem {
  return {
    id: `encounter:${id}`,
    kind: "encounter",
    title,
    sourcePath: "E:/media/source.mp4",
    projectId: "proj_identity",
    mediaId: "media_1",
    width: null,
    height: null,
    durationMs: Math.round((endSec - startSec) * 1000),
    favorite: false,
    trashedAt: null,
    createdAt: "2026-12-18T00:00:00.000Z",
    missing: false,
    encounter: {
      id,
      startSec,
      endSec,
      outcome: "recommended",
      reason: "fixture",
      title,
      description: title,
      confidence: 0.8,
      evidenceTimeline: extras.encounter?.evidenceTimeline,
    },
    ...extras,
  };
}

describe("highlight identity duplicate prevention", () => {
  it("identical footage at different timestamps", () => {
    const groups = consolidateHighlightCandidates([
      candidate({
        id: "early",
        startMs: 164000,
        endMs: 174000,
        frameHashes: ["aa", "bb", "cc"],
        confidence: 0.6,
      }),
      candidate({
        id: "late-strong",
        startMs: 1390000,
        endMs: 1400000,
        frameHashes: ["aa", "bb", "cc"],
        confidence: 0.92,
        scores: { ...SCORES, hookStrength: 0.95, payoff: 0.94, emotion: 0.9 },
      }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.representative.id).toBe("late-strong");
    expect(groups[0]?.reasons).toContain("repeated-footage");
  });

  it("overlapping detections from multiple providers", () => {
    const match = matchHighlightIdentity(
      candidate({ id: "whisper", startMs: 10000, endMs: 20000, title: "Wait what" }),
      candidate({ id: "qwen", startMs: 10100, endMs: 20040, title: "Wait what" }),
    );
    expect(match).toEqual({ duplicate: true, reason: "overlapping-window" });
  });

  it("repeated recordings", () => {
    const first = consolidateHighlightCandidates([
      candidate({
        id: "take-1",
        startMs: 164000,
        endMs: 174000,
        frameHashes: ["aa", "bb"],
      }),
      candidate({
        id: "take-1-again",
        startMs: 164000,
        endMs: 174000,
        frameHashes: ["aa", "bb"],
      }),
    ]);
    expect(first).toHaveLength(1);
  });

  it("distinct events with similar scenery", () => {
    const groups = consolidateHighlightCandidates([
      candidate({
        id: "door",
        startMs: 10000,
        endMs: 20000,
        title: "Door opens",
        transcript: "open the door",
        frameHashes: ["hall", "door", "open"],
      }),
      candidate({
        id: "chest",
        startMs: 21000,
        endMs: 31000,
        title: "Chest loot",
        transcript: "rare chest",
        frameHashes: ["hall", "chest", "loot"],
      }),
    ]);
    expect(groups.map((group) => group.representative.id)).toEqual(["door", "chest"]);
  });

  it("silent highlights", () => {
    const groups = consolidateHighlightCandidates([
      candidate({
        id: "silent-a",
        startMs: 50000,
        endMs: 60000,
        title: "A significant visual change is eligible without speech.",
        quote: "A significant visual change is eligible without speech.",
        transcript: "",
        frameHashes: ["s1", "s2", "s3"],
      }),
      candidate({
        id: "silent-b",
        startMs: 493000,
        endMs: 503000,
        title: "A significant visual change is eligible without speech.",
        quote: "A significant visual change is eligible without speech.",
        transcript: "",
        frameHashes: ["s1", "s2", "s3"],
        scores: { ...SCORES, hookStrength: 0.9, payoff: 0.88 },
      }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.representative.id).toBe("silent-b");
  });

  it("repeated speech with different visual events", () => {
    const match = matchHighlightIdentity(
      candidate({
        id: "speech-door",
        startMs: 10000,
        endMs: 20000,
        title: "Let's go",
        transcript: "lets go",
        frameHashes: ["door", "open", "hall"],
      }),
      candidate({
        id: "speech-fight",
        startMs: 800000,
        endMs: 810000,
        title: "Let's go",
        transcript: "lets go",
        frameHashes: ["fight", "hit", "win"],
      }),
    );
    expect(match.duplicate).toBe(false);
  });

  it("cancel and resume", () => {
    const rows = [
      candidate({
        id: "resume-a",
        startMs: 164000,
        endMs: 174000,
        frameHashes: ["aa", "bb"],
      }),
      candidate({
        id: "resume-b",
        startMs: 164050,
        endMs: 174020,
        frameHashes: ["aa", "bb"],
      }),
    ];
    expect(consolidateHighlightCandidates(rows)).toHaveLength(1);
    expect(consolidateHighlightCandidates(rows)).toHaveLength(1);
  });

  it("application restart", () => {
    const saved = project([
      moment({
        momentId: "enc_restart_a",
        startMs: 164000,
        endMs: 174000,
        identityEvidence: { frameHashes: ["aa", "bb", "cc"] },
      }),
      moment({
        momentId: "enc_restart_b",
        startMs: 1390000,
        endMs: 1400000,
        identityEvidence: { frameHashes: ["aa", "bb", "cc"] },
        scores: { ...SCORES, hookStrength: 0.95, payoff: 0.9 },
      }),
    ]);
    const first = galleryCardsFromProject(saved, readGalleryState("proj_identity"));
    const second = galleryCardsFromProject(saved, readGalleryState("proj_identity"));
    expect(first.map((card) => card.momentId)).toEqual(["enc_restart_b"]);
    expect(second.map((card) => card.momentId)).toEqual(first.map((card) => card.momentId));
    expect(saved.moments).toHaveLength(2);
  });

  it("multiple output formats", () => {
    const items = uniqueLibraryMediaItems([
      encounter("one", 10, 18, "Clutch finish"),
      {
        ...encounter("export-h", 10, 18, "horizontal.mp4"),
        id: "export:h",
        kind: "export",
        encounter: undefined,
        encounterId: "one",
        aspect: "horizontal",
      } as LibraryItem,
      {
        ...encounter("export-v", 10, 18, "vertical.mp4"),
        id: "export:v",
        kind: "export",
        encounter: undefined,
        encounterId: "one",
        aspect: "vertical",
      } as LibraryItem,
    ]);
    const groups = groupLibraryClips(items);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.horizontal?.id).toBe("export:h");
    expect(groups[0]?.vertical?.id).toBe("export:v");
  });

  it("non-destructive clip revisions", () => {
    const saved = project([
      moment({ momentId: "enc_edit", startMs: 164000, endMs: 174000 }),
    ]);
    const edited = persistGalleryEdit(
      readGalleryState("proj_identity"),
      "enc_edit",
      {
        startMs: 165000,
        endMs: 173000,
        captionsEnabled: true,
        layout: "floating",
        facecam: "",
      },
      saved.media[0] ?? null,
    );
    const cards = galleryCardsFromProject(saved, edited);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.durationMs).toBe(8000);
    expect(saved.moments[0]?.startMs).toBe(164000);
    expect(saved.moments).toHaveLength(1);
  });

  it("thumbnail and preview identity", () => {
    const saved = project([
      moment({
        momentId: "enc_thumb_a",
        startMs: 164000,
        endMs: 174000,
        previewPath: "/stills/a.jpg",
        identityEvidence: { frameHashes: ["aa", "bb"] },
      }),
      moment({
        momentId: "enc_thumb_b",
        startMs: 200000,
        endMs: 212000,
        quote: "Chest loot",
        previewPath: "/stills/b.jpg",
        identityEvidence: { frameHashes: ["zz", "yy"] },
      }),
    ]);
    const cards = galleryCardsFromProject(saved, readGalleryState("proj_identity"));
    expect(cards).toHaveLength(2);
    expect(cards[0]?.thumbnailPath).toBe("/stills/a.jpg");
    expect(cards[1]?.thumbnailPath).toBe("/stills/b.jpg");
    expect(cards[0]?.durationMs).toBe(10000);
    expect(cards[1]?.durationMs).toBe(12000);
    expect(
      galleryThumbnailCacheKey({
        projectId: "proj_identity",
        momentId: cards[0]!.momentId,
        aspect: "vertical",
        startMs: cards[0]!.startMs,
        endMs: cards[0]!.endMs,
        layout: "floating",
      }),
    ).not.toBe(
      galleryThumbnailCacheKey({
        projectId: "proj_identity",
        momentId: cards[1]!.momentId,
        aspect: "vertical",
        startMs: cards[1]!.startMs,
        endMs: cards[1]!.endMs,
        layout: "floating",
      }),
    );
  });

  it("selects the strongest representative rather than the earliest or longest", () => {
    const best = selectStrongestRepresentative([
      candidate({
        id: "early-long",
        startMs: 1000,
        endMs: 21000,
        scores: { ...SCORES, hookStrength: 0.4, payoff: 0.4 },
      }),
      candidate({
        id: "later-short",
        startMs: 4000,
        endMs: 12000,
        scores: { ...SCORES, hookStrength: 0.95, payoff: 0.93, emotion: 0.9 },
      }),
    ]);
    expect(best.id).toBe("later-short");
  });

  it("Home, Highlights, and Media Library share canonical counts", () => {
    const saved = project([
      moment({
        momentId: "enc_home_a",
        startMs: 164000,
        endMs: 174000,
        identityEvidence: { frameHashes: ["aa", "bb"] },
      }),
      moment({
        momentId: "enc_home_b",
        startMs: 1390000,
        endMs: 1400000,
        identityEvidence: { frameHashes: ["aa", "bb"] },
        scores: { ...SCORES, hookStrength: 0.9, payoff: 0.9 },
      }),
      moment({
        momentId: "enc_home_c",
        category: "Needs Review",
        startMs: 20000,
        endMs: 28000,
        quote: "Maybe later",
        identityEvidence: { frameHashes: ["n1", "n2"] },
      }),
    ]);
    const cards = galleryCardsFromProject(saved, readGalleryState("proj_identity"));
    const library = alignLibraryItemsToProjectHighlights(
      applyCanonicalMediaContract([
        encounter("home_a", 164, 174, "Door opens", {
          encounter: {
            id: "home_a",
            startSec: 164,
            endSec: 174,
            outcome: "recommended",
            reason: "fixture",
            title: "Door opens",
            description: "Door opens",
            evidenceTimeline: [
              { atSec: 164, kind: "frame", text: "aa" },
              { atSec: 165, kind: "frame", text: "bb" },
            ],
          },
        }),
        encounter("home_b", 1390, 1400, "Door opens", {
          encounter: {
            id: "home_b",
            startSec: 1390,
            endSec: 1400,
            outcome: "recommended",
            reason: "fixture",
            title: "Door opens",
            description: "Door opens",
            evidenceTimeline: [
              { atSec: 1390, kind: "frame", text: "aa" },
              { atSec: 1391, kind: "frame", text: "bb" },
            ],
          },
        }),
        encounter("home_c", 20, 28, "Maybe later"),
      ]),
      saved,
    );
    expect(homeHighlightCountsFromProject(saved)).toEqual({
      recommended: 1,
      needsReview: 1,
      uniqueMoments: 2,
    });
    expect(cards).toHaveLength(2);
    expect(library.filter((item) => item.encounter)).toHaveLength(2);
    expect(homeHighlightCounts(library).uniqueMoments).toBe(2);
  });

  it("preserves a user decision on a collapsed duplicate", () => {
    const saved = project([
      moment({
        momentId: "enc_keep",
        startMs: 164000,
        identityEvidence: { frameHashes: ["aa", "bb"] },
      }),
      moment({
        momentId: "enc_dup",
        startMs: 1390000,
        endMs: 1400000,
        identityEvidence: { frameHashes: ["aa", "bb"] },
      }),
    ]);
    const state = applyGalleryDecision(readGalleryState("proj_identity"), "enc_dup", "approved");
    const cards = galleryCardsFromProject(saved, state);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.decision).toBe("approved");
  });

  it("does not rewrite saved moments while consolidating for display", () => {
    const saved = project([
      moment({
        momentId: "enc_a",
        identityEvidence: { frameHashes: ["aa"] },
      }),
      moment({
        momentId: "enc_b",
        startMs: 493000,
        endMs: 503000,
        identityEvidence: { frameHashes: ["aa"] },
      }),
    ]);
    const before = JSON.stringify(saved.moments);
    consolidateProjectMoments(saved);
    galleryCardsFromProject(saved, readGalleryState("proj_identity"));
    expect(JSON.stringify(saved.moments)).toBe(before);
  });

  it("does not consolidate the five known ids without candidate evidence", () => {
    const ids = [
      "lf-visual-168000",
      "lf-visual-191000",
      "lf-visual-497000",
      "lf-visual-1094000",
      "lf-visual-1395000",
    ];
    const hashes = [
      ["wall-a", "wall-b", "wall-c"],
      ["door-a", "door-b", "door-c"],
      ["ledge-a", "ledge-b", "ledge-c"],
      ["chest-a", "chest-b", "chest-c"],
      ["fight-a", "fight-b", "fight-c"],
    ];
    const starts = [164000, 187000, 493000, 1090000, 1391000];
    const saved = project(
      ids.map((momentId, index) =>
        moment({
          momentId,
          startMs: starts[index],
          endMs: starts[index]! + 10000,
          quote: "A significant visual change is eligible without speech.",
          explanation: "A significant visual change is eligible without speech.",
          previewPath: null,
          identityEvidence: { frameHashes: hashes[index] },
        }),
      ),
      "",
    );
    const cards = galleryCardsFromProject(saved, readGalleryState("proj_identity"));
    expect(cards.filter((card) => card.queue === "recommended")).toHaveLength(5);
  });

  it("consolidates renamed ids from ordered frames sampled inside each range", () => {
    const frames = ["a1b2c3d4e5f60718", "91a0b8c7d6e5f403", "0f1e2d3c4b5a6978"];
    const saved = project(
      [
        moment({
          momentId: "enc_range_early",
          startMs: 164000,
          endMs: 174000,
          quote: "A significant visual change is eligible without speech.",
          previewPath: null,
          scores: { ...SCORES, hookStrength: 0.4, payoff: 0.4 },
        }),
        moment({
          momentId: "enc_range_late",
          startMs: 1090000,
          endMs: 1100000,
          quote: "A significant visual change is eligible without speech.",
          previewPath: null,
          scores: { ...SCORES, hookStrength: 0.92, payoff: 0.9 },
        }),
      ],
      "",
    );
    const rangeEvidence = {
      "media_1:164000:174000": { frameHashes: frames },
      "media_1:1090000:1100000": { frameHashes: frames },
    };
    const cards = galleryCardsFromProject(
      saved,
      readGalleryState("proj_identity"),
      rangeEvidence,
    );
    expect(cards).toHaveLength(1);
    expect(cards[0]?.momentId).toBe("enc_range_late");
    expect(JSON.stringify(saved.moments)).toContain("enc_range_early");
  });

  it("remaps exports onto the representative without a project-id special case", () => {
    const frames = ["aa11bb22cc33dd44", "ee55ff6677889900"];
    const saved = {
      ...project(
        [
          moment({
            momentId: "enc_export_parent",
            startMs: 164000,
            endMs: 174000,
            identityEvidence: { frameHashes: frames },
            scores: { ...SCORES, hookStrength: 0.4, payoff: 0.4 },
          }),
          moment({
            momentId: "enc_export_keep",
            startMs: 1090000,
            endMs: 1100000,
            identityEvidence: { frameHashes: frames },
            scores: { ...SCORES, hookStrength: 0.95, payoff: 0.93 },
          }),
        ],
        "",
      ),
      projectId: "proj_export_remap",
    };
    const library = alignLibraryItemsToProjectHighlights(
      [
        encounter("export_parent", 164, 174, "Encounter at 164.0s", {
          id: "encounter:export_parent",
          projectId: saved.projectId,
          encounter: {
            id: "export_parent",
            startSec: 164,
            endSec: 174,
            outcome: "recommended",
            reason: "fixture",
            title: "Encounter at 164.0s",
          },
        }),
        encounter("export_keep", 1090, 1100, "Encounter at 1090.0s", {
          id: "encounter:export_keep",
          projectId: saved.projectId,
          encounter: {
            id: "export_keep",
            startSec: 1090,
            endSec: 1100,
            outcome: "recommended",
            reason: "fixture",
            title: "Encounter at 1090.0s",
          },
        }),
        {
          ...encounter("export-h", 164, 174, "horizontal.mp4"),
          id: "export:horizontal",
          kind: "export",
          projectId: saved.projectId,
          encounter: undefined,
          encounterId: "export_parent",
          aspect: "horizontal",
        } as LibraryItem,
        {
          ...encounter("export-v", 164, 174, "vertical.mp4"),
          id: "export:vertical",
          kind: "export",
          projectId: saved.projectId,
          encounter: undefined,
          encounterId: "export_parent",
          aspect: "vertical",
        } as LibraryItem,
      ],
      saved,
    );
    expect(library.filter((item) => item.encounter)).toHaveLength(1);
    expect(library.some((item) => item.id === "export:horizontal")).toBe(true);
    expect(library.some((item) => item.id === "export:vertical")).toBe(true);
    expect(
      library.find((item) => item.id === "export:horizontal")?.encounterId,
    ).toBe("export_keep");
  });

  it("does not fall back to the recording thumbnail when previewPath is missing", () => {
    const saved = project([
      moment({
        momentId: "enc_missing_preview",
        previewPath: null,
      }),
    ]);
    saved.media[0]!.thumbnailPath = "/stills/recording.jpg";
    const cards = galleryCardsFromProject(saved, readGalleryState("proj_identity"));
    expect(cards[0]?.thumbnailPath).toBeNull();
    saved.moments[0]!.previewPath = "/stills/recording.jpg";
    const rebound = galleryCardsFromProject(saved, readGalleryState("proj_identity"));
    expect(rebound[0]?.thumbnailPath).toBeNull();
  });

  it("fails if consolidation depends on the five known shield-beat ids", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const source = readFileSync(
      resolve(process.cwd(), "src/lib/highlightIdentity.ts"),
      "utf8",
    );
    expect(source).not.toContain("proj_b24b8e5874554de6bbe30e20bb08da3b");
    expect(source).not.toContain("01239f271d25802a8750a2472ba80300599ad48b315ffaf1fe94b229d143a12e");
    expect(source).not.toContain("lf-visual-168000");
    expect(source).not.toContain("lf-visual-191000");
    expect(source).not.toContain("lf-visual-497000");
    expect(source).not.toContain("lf-visual-1094000");
    expect(source).not.toContain("lf-visual-1395000");
    expect(source).not.toContain("wide-shield-door");
    expect(source).not.toContain("close-shield-rope");
  });

  it("library ingest identity hides distant repeated footage without dropping unique events", () => {
    const unique = uniqueHighlightItems([
      encounter("lib_a", 164, 174, "Door opens", {
        encounter: {
          id: "lib_a",
          startSec: 164,
          endSec: 174,
          outcome: "recommended",
          reason: "fixture",
          title: "Door opens",
          evidenceTimeline: [
            { atSec: 164, kind: "frame", text: "aa" },
            { atSec: 165, kind: "frame", text: "bb" },
          ],
        },
      }),
      encounter("lib_b", 1390, 1400, "Door opens", {
        encounter: {
          id: "lib_b",
          startSec: 1390,
          endSec: 1400,
          outcome: "recommended",
          reason: "fixture",
          title: "Door opens",
          evidenceTimeline: [
            { atSec: 1390, kind: "frame", text: "aa" },
            { atSec: 1391, kind: "frame", text: "bb" },
          ],
        },
      }),
      encounter("lib_c", 200, 212, "Chest loot"),
    ]);
    expect(unique.map((item) => item.id).sort()).toEqual(["encounter:lib_a", "encounter:lib_c"]);
  });

  it("consolidates identical unseen footage at distant timestamps", () => {
    const groups = consolidateHighlightCandidates([
      candidate({
        id: "unseen-early",
        startMs: 41250,
        endMs: 49800,
        title: "Ridge push",
        transcript: "push the ridge now",
        frameHashes: ["a1b2c3d4e5f60718", "91a0b8c7d6e5f403", "0f1e2d3c4b5a6978"],
      }),
      candidate({
        id: "unseen-late",
        startMs: 880400,
        endMs: 889100,
        title: "Ridge push",
        transcript: "push the ridge now",
        frameHashes: ["a1b2c3d4e5f60718", "91a0b8c7d6e5f403", "0f1e2d3c4b5a6978"],
        scores: { ...SCORES, hookStrength: 0.91, payoff: 0.9 },
      }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.representative.id).toBe("unseen-late");
    expect(groups[0]?.reasons).toContain("repeated-footage");
  });

  it("keeps distant footage separate when resolution hashes do not match", () => {
    const match = matchHighlightIdentity(
      candidate({
        id: "res-keep-a",
        startMs: 22000,
        endMs: 31000,
        title: "Bridge hold",
        transcript: "hold the bridge",
        frameHashes: ["ffff0000aaaabbbb", "1111222233334444", "abcdabcdabcdabcd"],
      }),
      candidate({
        id: "res-keep-b",
        startMs: 640000,
        endMs: 649000,
        title: "Bridge hold",
        transcript: "hold the bridge",
        frameHashes: ["0000ffff55554444", "9999888877776666", "1234123412341234"],
      }),
    );
    expect(match.duplicate).toBe(false);
  });

  it("does not collapse distant clips from dialogue and audio alone", () => {
    const match = matchHighlightIdentity(
      candidate({
        id: "audio-line-a",
        startMs: 18000,
        endMs: 27000,
        title: "Callout",
        transcript: "behind you watch out",
        audioSignature: "1234567890123456",
        frameHashes: null,
      }),
      candidate({
        id: "audio-line-b",
        startMs: 710000,
        endMs: 719000,
        title: "Callout",
        transcript: "behind you watch out",
        audioSignature: "1234567890123456",
        frameHashes: null,
      }),
    );
    expect(match.duplicate).toBe(false);
  });

  it("consolidates unseen footage when stored embeddings and speech agree", () => {
    const match = matchHighlightIdentity(
      candidate({
        id: "embed-early",
        startMs: 54000,
        endMs: 63000,
        title: "Roof drop",
        transcript: "dropping onto the roof",
        visualEmbedding: [0.2, 0.8, 0.1, 0.4],
        frameHashes: null,
      }),
      candidate({
        id: "embed-late",
        startMs: 802000,
        endMs: 811000,
        title: "Roof drop",
        transcript: "dropping onto the roof",
        visualEmbedding: [0.21, 0.79, 0.11, 0.39],
        frameHashes: null,
      }),
    );
    expect(match).toEqual({ duplicate: true, reason: "perceptual-similarity" });
  });

  it("does not treat embeddings alone as a duplicate", () => {
    const match = matchHighlightIdentity(
      candidate({
        id: "embed-only-a",
        startMs: 11000,
        endMs: 20000,
        title: "Quiet hall",
        transcript: "",
        visualEmbedding: [0.9, 0.1, 0.2, 0.3],
        frameHashes: null,
      }),
      candidate({
        id: "embed-only-b",
        startMs: 410000,
        endMs: 419000,
        title: "Quiet hall",
        transcript: "",
        visualEmbedding: [0.91, 0.11, 0.19, 0.31],
        frameHashes: null,
      }),
    );
    expect(match.duplicate).toBe(false);
  });

  it("consolidates the same footage at different resolutions when hashes stay close", () => {
    const match = matchHighlightIdentity(
      candidate({
        id: "res-1080",
        startMs: 22000,
        endMs: 31000,
        frameHashes: ["ffff0000aaaabbbb", "1111222233334444", "abcdabcdabcdabcd"],
      }),
      candidate({
        id: "res-720",
        startMs: 640000,
        endMs: 649000,
        frameHashes: ["fffe0000aaaabbbb", "1111222233334444", "abcdabcdabcdabce"],
      }),
    );
    expect(match.duplicate).toBe(true);
  });

  it("consolidates the same event with slightly different boundaries", () => {
    const match = matchHighlightIdentity(
      candidate({
        id: "bound-a",
        startMs: 54000,
        endMs: 63000,
        title: "Vault open",
        transcript: "the vault is open",
      }),
      candidate({
        id: "bound-b",
        startMs: 54600,
        endMs: 63800,
        title: "Vault open",
        transcript: "the vault is open",
      }),
    );
    expect(match).toEqual({ duplicate: true, reason: "overlapping-window" });
  });

  it("preserves the same gameplay with a genuinely different reaction", () => {
    const match = matchHighlightIdentity(
      candidate({
        id: "react-calm",
        startMs: 70000,
        endMs: 80000,
        title: "Quiet clear",
        transcript: "cleared the room",
        frameHashes: ["map111", "room222", "clear333"],
      }),
      candidate({
        id: "react-scream",
        startMs: 410000,
        endMs: 420000,
        title: "Panic clear",
        transcript: "cleared the room",
        frameHashes: ["map111", "room222", "scream999"],
      }),
    );
    expect(match.duplicate).toBe(false);
  });

  it("preserves different kills on the same FPS map", () => {
    const groups = consolidateHighlightCandidates([
      candidate({
        id: "kill-a",
        startMs: 120000,
        endMs: 129000,
        title: "Mid pick",
        transcript: "got one mid",
        frameHashes: ["dust-mid", "peek-left", "kill-one"],
      }),
      candidate({
        id: "kill-b",
        startMs: 310000,
        endMs: 319000,
        title: "Long pick",
        transcript: "got one long",
        frameHashes: ["dust-mid", "hold-long", "kill-two"],
      }),
    ]);
    expect(groups.map((group) => group.representative.id).sort()).toEqual(["kill-a", "kill-b"]);
  });

  it("preserves different jump scares in the same hallway", () => {
    const groups = consolidateHighlightCandidates([
      candidate({
        id: "scare-a",
        startMs: 15000,
        endMs: 24000,
        title: "Hall scare",
        transcript: "",
        frameHashes: ["hall-dark", "hall-dark", "figure-close"],
      }),
      candidate({
        id: "scare-b",
        startMs: 205000,
        endMs: 214000,
        title: "Hall scare",
        transcript: "",
        frameHashes: ["hall-dark", "door-slam", "empty-hall"],
      }),
    ]);
    expect(groups).toHaveLength(2);
  });

  it("does not treat repeated dialogue alone as a duplicate", () => {
    const match = matchHighlightIdentity(
      candidate({
        id: "line-game",
        startMs: 33000,
        endMs: 42000,
        title: "Callout",
        transcript: "behind you watch out",
        frameHashes: ["arena-a", "turn-a", "fight-a"],
      }),
      candidate({
        id: "line-other",
        startMs: 510000,
        endMs: 519000,
        title: "Callout",
        transcript: "behind you watch out",
        frameHashes: ["street-b", "car-b", "crash-b"],
      }),
    );
    expect(match.duplicate).toBe(false);
  });

  it("does not treat a static webcam or HUD still as a duplicate", () => {
    const match = matchHighlightIdentity(
      candidate({
        id: "static-a",
        startMs: 8000,
        endMs: 17000,
        title: "Lobby wait",
        transcript: "",
        frameHashes: ["camstatic", "camstatic", "camstatic"],
      }),
      candidate({
        id: "static-b",
        startMs: 260000,
        endMs: 269000,
        title: "Lobby wait",
        transcript: "",
        frameHashes: ["camstatic", "camstatic", "camstatic"],
      }),
    );
    expect(match.duplicate).toBe(false);
  });

  it("groups horizontal and vertical versions under one highlight", () => {
    const items = uniqueLibraryMediaItems([
      encounter("hv-one", 48, 57, "Bridge hold"),
      {
        ...encounter("hv-h", 48, 57, "horizontal.mp4"),
        id: "export:hv-h",
        kind: "export",
        encounter: undefined,
        encounterId: "hv-one",
        aspect: "horizontal",
      } as LibraryItem,
      {
        ...encounter("hv-v", 48, 57, "vertical.mp4"),
        id: "export:hv-v",
        kind: "export",
        encounter: undefined,
        encounterId: "hv-one",
        aspect: "vertical",
      } as LibraryItem,
    ]);
    expect(items.filter((item) => item.encounter)).toHaveLength(1);
    expect(items.filter((item) => item.kind === "export")).toHaveLength(2);
  });

  it("asks for deep evidence only when cheap overlap cannot decide", () => {
    const overlapping = project([
      moment({ momentId: "cheap-a", startMs: 10000, endMs: 18000 }),
      moment({ momentId: "cheap-b", startMs: 10400, endMs: 18200 }),
    ]);
    expect(momentsNeedingDeepEvidence(overlapping)).toEqual([]);
    const distant = project(
      [
        moment({ momentId: "deep-a", startMs: 10000, endMs: 18000, previewPath: null }),
        moment({ momentId: "deep-b", startMs: 90000, endMs: 98000, previewPath: null }),
      ],
      "",
    );
    expect(momentsNeedingDeepEvidence(distant).sort()).toEqual(["deep-a", "deep-b"]);
  });

  it("measures cheap duplicate detection overhead on unseen candidates", () => {
    const rows = Array.from({ length: 240 }, (_, index) =>
      candidate({
        id: `perf-${index}`,
        startMs: index * 15000,
        endMs: index * 15000 + 8000,
        title: `Event ${index}`,
        transcript: `unique line ${index} happens now`,
        frameHashes: [`h${index}a`, `h${index}b`, `h${index}c`],
      }),
    );
    const started = performance.now();
    const groups = consolidateHighlightCandidates(rows);
    const elapsed = performance.now() - started;
    expect(groups).toHaveLength(240);
    expect(elapsed).toBeLessThan(250);
  });

  it("does not regroup gallery cards from browser session hashes", () => {
    clearRangeEvidenceCache();
    sessionStorage.clear();
    const frames = [
      "aa11bb22cc33dd44",
      "bb22cc33dd44ee55",
      "cc33dd44ee55ff66",
      "dd44ee55ff667788",
      "ee55ff6677889900",
    ];
    const saved = {
      ...project(
        [
          moment({
            momentId: "unseen-session-early",
            startMs: 27_400,
            endMs: 36_900,
            quote: "Ridge hold",
            previewPath: null,
            scores: { ...SCORES, hookStrength: 0.41, payoff: 0.4 },
          }),
          moment({
            momentId: "unseen-session-late",
            startMs: 812_200,
            endMs: 821_700,
            quote: "Ridge hold",
            previewPath: null,
            scores: { ...SCORES, hookStrength: 0.93, payoff: 0.91 },
          }),
        ],
        "",
      ),
      projectId: "proj_unseen_session",
    };
    writeRangeEvidence(
      rangeEvidenceKey("media_1", 27_400, 36_900),
      { frameHashes: frames },
    );
    writeRangeEvidence(
      rangeEvidenceKey("media_1", 812_200, 821_700),
      { frameHashes: frames },
    );
    const cards = galleryCardsFromProject(
      saved,
      readGalleryState("proj_unseen_session"),
    );
    expect(cards.map((card) => card.momentId)).toEqual([
      "unseen-session-early",
      "unseen-session-late",
    ]);
    expect(JSON.stringify(saved.moments)).not.toContain("frameHashes");
    expect(saved.moments).toHaveLength(2);
    clearRangeEvidenceCache();
    sessionStorage.clear();
  });

  it("keeps unseen distant ranges separate when ordered hashes differ", () => {
    const match = matchHighlightIdentity(
      candidate({
        id: "unseen-diff-a",
        startMs: 19_800,
        endMs: 29_200,
        title: "Canal jump",
        transcript: "",
        frameHashes: [
          "0102030405060708",
          "1112131415161718",
          "2122232425262728",
          "3132333435363738",
          "4142434445464748",
        ],
      }),
      candidate({
        id: "unseen-diff-b",
        startMs: 640_100,
        endMs: 649_500,
        title: "Canal jump",
        transcript: "",
        frameHashes: [
          "f0e0d0c0b0a09080",
          "e1d1c1b1a1918171",
          "d2c2b2a292827262",
          "c3b3a39383736353",
          "b4a4948474645444",
        ],
      }),
    );
    expect(match.duplicate).toBe(false);
  });

  it("consolidates distant repeats when a one-sample boundary shift still matches", () => {
    const match = matchHighlightIdentity(
      candidate({
        id: "unseen-shift-a",
        startMs: 33_150,
        endMs: 42_650,
        title: "Vault rush",
        transcript: "",
        frameHashes: [
          "a1b2c3d4e5f60718",
          "91a0b8c7d6e5f403",
          "0f1e2d3c4b5a6978",
          "13579bdf2468ace0",
          "fedcba9876543210",
        ],
      }),
      candidate({
        id: "unseen-shift-b",
        startMs: 905_400,
        endMs: 914_900,
        title: "Vault rush",
        transcript: "",
        frameHashes: [
          "91a0b8c7d6e5f403",
          "0f1e2d3c4b5a6978",
          "13579bdf2468ace0",
          "fedcba9876543210",
          "0a1b2c3d4e5f6789",
        ],
      }),
    );
    expect(match).toEqual({ duplicate: true, reason: "repeated-footage" });
  });

  it("does not collapse similar scenery that only shares a repeated tail", () => {
    const match = matchHighlightIdentity(
      candidate({
        id: "unseen-scenery-a",
        startMs: 48_200,
        endMs: 57_700,
        title: "Hall turn",
        transcript: "",
        frameHashes: [
          "1111000011110000",
          "2222000022220000",
          "aaaaaaaaaaaaaaaa",
          "aaaaaaaaaaaaaaab",
          "aaaaaaaaaaaaaaac",
        ],
      }),
      candidate({
        id: "unseen-scenery-b",
        startMs: 771_050,
        endMs: 780_550,
        title: "Hall turn",
        transcript: "",
        frameHashes: [
          "ffff0000ffff0000",
          "aaaaaaaaaaaaaaaa",
          "aaaaaaaaaaaaaaab",
          "aaaaaaaaaaaaaaac",
          "0000ffff0000ffff",
        ],
      }),
    );
    expect(match.duplicate).toBe(false);
  });

  it("consolidates a phase-shifted copy of the same unseen footage", () => {
    const shared = [
      "1020304050607080",
      "2131415161718191",
      "3242526272829303",
      "435363738393a3b3",
      "5464748494a4b4c4",
      "65758595a5b5c5d5",
      "768696a6b6c6d6e6",
    ];
    const match = matchHighlightIdentity(
      candidate({
        id: "unseen-phase-a",
        startMs: 41_600,
        endMs: 51_600,
        title: "Canal hold",
        transcript: "",
        frameHashes: [
          "0f1e2d3c4b5a6978",
          "89abcdef01234567",
          ...shared,
        ],
      }),
      candidate({
        id: "unseen-phase-b",
        startMs: 688_200,
        endMs: 698_200,
        title: "Canal hold",
        transcript: "",
        frameHashes: [
          ...shared,
          "fedcba9876543210",
          "13579bdf2468ace0",
        ],
      }),
    );
    expect(match).toEqual({ duplicate: true, reason: "repeated-footage" });
  });

  it("keeps a same-room different-action pair separate", () => {
    const match = matchHighlightIdentity(
      candidate({
        id: "unseen-room-early",
        startMs: 26_300,
        endMs: 36_300,
        title: "Atrium look",
        transcript: "",
        frameHashes: [
          "0101010101010101",
          "1212121212121212",
          "2323232323232323",
          "3434343434343434",
          "4545454545454545",
          "5656565656565656",
          "6767676767676767",
          "7878787878787878",
          "8989898989898989",
        ],
      }),
      candidate({
        id: "unseen-room-later",
        startMs: 418_700,
        endMs: 428_700,
        title: "Atrium look",
        transcript: "",
        frameHashes: [
          "0101010101010101",
          "9a9a9a9a9a9a9a9a",
          "abababababababab",
          "bcbcbcbcbcbcbcbc",
          "cdcdcdcdcdcdcdcd",
          "dededededededede",
          "efefefefefefefef",
          "f0f0f0f0f0f0f0f0",
          "0e0e0e0e0e0e0e0e",
        ],
      }),
    );
    expect(match.duplicate).toBe(false);
  });

  it("does not treat a shared prop hold as the same footage", () => {
    const hold = [
      "aaaaaaaaaaaaaaaa",
      "aaaaaaaaaaaaaaab",
      "aaaaaaaaaaaaaaac",
      "aaaaaaaaaaaaaaad",
    ];
    const match = matchHighlightIdentity(
      candidate({
        id: "unseen-prop-a",
        startMs: 15_400,
        endMs: 25_400,
        title: "Relic hold",
        transcript: "",
        frameHashes: [
          "1111111111111111",
          "2222222222222222",
          ...hold,
          "3333333333333333",
        ],
      }),
      candidate({
        id: "unseen-prop-b",
        startMs: 530_800,
        endMs: 540_800,
        title: "Relic hold",
        transcript: "",
        frameHashes: [
          "4444444444444444",
          "5555555555555555",
          ...hold,
          "6666666666666666",
        ],
      }),
    );
    expect(match.duplicate).toBe(false);
  });

  it("consolidates a phase-shifted copy whose overlap is a near-static hold", () => {
    const hold = [
      "aaaaaaaaaaaaaaaa",
      "aaaaaaaaaaaaaaab",
      "aaaaaaaaaaaaaaac",
      "aaaaaaaaaaaaaaad",
      "aaaaaaaaaaaaaaae",
    ];
    const surround = [
      "3030303030303030",
      "4040404040404040",
    ];
    const match = matchHighlightIdentity(
      candidate({
        id: "unseen-hold-phase-a",
        startMs: 58_200,
        endMs: 68_200,
        title: "Lantern hold",
        transcript: "",
        frameHashes: [
          "1010101010101010",
          "2020202020202020",
          ...hold,
          ...surround,
        ],
      }),
      candidate({
        id: "unseen-hold-phase-b",
        startMs: 744_600,
        endMs: 754_600,
        title: "Lantern hold",
        transcript: "",
        frameHashes: [
          ...hold,
          ...surround,
          "5050505050505050",
          "6060606060606060",
        ],
      }),
    );
    expect(match).toEqual({ duplicate: true, reason: "repeated-footage" });
  });

  it("consolidates a half-window overlap of the same changing frames", () => {
    const shared = [
      "1020304050607080",
      "2131415161718191",
      "3242526272829303",
      "435363738393a3b3",
      "5464748494a4b4c4",
    ];
    const match = matchHighlightIdentity(
      candidate({
        id: "unseen-half-move-a",
        startMs: 36_800,
        endMs: 46_800,
        title: "Canal walk",
        transcript: "",
        frameHashes: [
          "0f1e2d3c4b5a6978",
          "1e2d3c4b5a697887",
          "2d3c4b5a69788796",
          "3c4b5a69788796a5",
          "4b5a69788796a5b4",
          ...shared,
        ],
      }),
      candidate({
        id: "unseen-half-move-b",
        startMs: 905_200,
        endMs: 915_200,
        title: "Canal walk",
        transcript: "",
        frameHashes: [
          ...shared,
          "5a69788796a5b4c3",
          "69788796a5b4c3d2",
          "788796a5b4c3d2e1",
          "8796a5b4c3d2e1f0",
          "96a5b4c3d2e1f00f",
        ],
      }),
    );
    expect(match).toEqual({ duplicate: true, reason: "repeated-footage" });
  });

  it("keeps a majority hold separate when the surrounding action differs", () => {
    const hold = [
      "abababababababab",
      "abababababababac",
      "abababababababad",
      "abababababababae",
      "abababababababaf",
      "abababababababa9",
    ];
    const match = matchHighlightIdentity(
      candidate({
        id: "unseen-hold-edge-a",
        startMs: 27_400,
        endMs: 37_400,
        title: "Corner hold",
        transcript: "",
        frameHashes: [
          "1111000011110000",
          "2222000022220000",
          "3333000033330000",
          "4444000044440000",
          ...hold,
        ],
      }),
      candidate({
        id: "unseen-hold-edge-b",
        startMs: 812_600,
        endMs: 822_600,
        title: "Corner hold",
        transcript: "",
        frameHashes: [
          ...hold,
          "6666000066660000",
          "7777000077770000",
          "8888000088880000",
          "9999000099990000",
        ],
      }),
    );
    expect(match.duplicate).toBe(false);
  });

  it("keeps clips separate when only a near-static hold is shared", () => {
    const hold = [
      "bbbbbbbbbbbbbbbb",
      "bbbbbbbbbbbbbbbc",
      "bbbbbbbbbbbbbbbd",
      "bbbbbbbbbbbbbbbe",
      "bbbbbbbbbbbbbbbf",
    ];
    const match = matchHighlightIdentity(
      candidate({
        id: "unseen-hold-only-a",
        startMs: 63_100,
        endMs: 73_100,
        title: "Relic pause",
        transcript: "",
        frameHashes: [
          "0101010101010101",
          "1212121212121212",
          ...hold,
          "2323232323232323",
        ],
      }),
      candidate({
        id: "unseen-hold-only-b",
        startMs: 801_400,
        endMs: 811_400,
        title: "Relic pause",
        transcript: "",
        frameHashes: [
          "3434343434343434",
          "4545454545454545",
          ...hold,
          "5656565656565656",
        ],
      }),
    );
    expect(match.duplicate).toBe(false);
  });

  it("keeps a distant copy in the group after an overlapping neighbor joins first", () => {
    const core = [
      "1020304050607080",
      "2131415161718191",
      "3242526272829303",
      "435363738393a3b3",
      "5464748494a4b4c4",
      "65758595a5b5c5d5",
      "768696a6b6c6d6e6",
      "8797a7b7c7d7e7f7",
      "98a8b8c8d8e8f808",
      "a9b9c9d9e9f90919",
      "bacbdcedfe0f1021",
      "cbdcedfe0f102132",
    ];
    const neighborFrames = core.slice(0, 10);
    const earlyFrames = core.slice(2, 12);
    const shiftedFrames = [
      ...core.slice(7, 12),
      "d0e0f00112233445",
      "e1f1021324354657",
      "f203142536475869",
      "031425364758697a",
      "1425364758697a8b",
    ];
    const neighbor = candidate({
      id: "unseen-neighbor-overlap",
      startMs: 41_200,
      endMs: 51_200,
      title: "Canal walk",
      transcript: "",
      frameHashes: neighborFrames,
    });
    const early = candidate({
      id: "unseen-copy-early",
      startMs: 44_600,
      endMs: 54_600,
      title: "Canal walk",
      transcript: "",
      frameHashes: earlyFrames,
    });
    const late = candidate({
      id: "unseen-copy-late",
      startMs: 918_400,
      endMs: 928_400,
      title: "Canal walk",
      transcript: "",
      frameHashes: shiftedFrames,
    });
    expect(matchHighlightIdentity(neighbor, early).duplicate).toBe(true);
    expect(matchHighlightIdentity(early, late).duplicate).toBe(true);
    expect(matchHighlightIdentity(neighbor, late).duplicate).toBe(false);
    const groups = consolidateHighlightCandidates([neighbor, early, late]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.memberIds.sort()).toEqual([
      "unseen-copy-early",
      "unseen-copy-late",
      "unseen-neighbor-overlap",
    ]);
  });

  it("does not use session range hashes to hide a Needs Review neighbor", () => {
    clearRangeEvidenceCache();
    sessionStorage.clear();
    const core = [
      "1020304050607080",
      "2131415161718191",
      "3242526272829303",
      "435363738393a3b3",
      "5464748494a4b4c4",
      "65758595a5b5c5d5",
      "768696a6b6c6d6e6",
      "8797a7b7c7d7e7f7",
      "98a8b8c8d8e8f808",
      "a9b9c9d9e9f90919",
      "bacbdcedfe0f1021",
      "cbdcedfe0f102132",
    ];
    const saved = {
      ...project(
        [
          moment({
            momentId: "unseen-session-neighbor",
            startMs: 41_200,
            endMs: 51_200,
            category: "Needs Review",
            quote: "Canal walk",
            previewPath: null,
          }),
          moment({
            momentId: "unseen-session-early",
            startMs: 44_600,
            endMs: 54_600,
            quote: "Canal walk",
            previewPath: null,
          }),
          moment({
            momentId: "unseen-session-late",
            startMs: 918_400,
            endMs: 928_400,
            quote: "Canal walk",
            previewPath: null,
            scores: { ...SCORES, hookStrength: 0.93, payoff: 0.91 },
          }),
        ],
        "",
      ),
      projectId: "proj_unseen_session_group",
    };
    writeRangeEvidence(rangeEvidenceKey("media_1", 41_200, 51_200), {
      frameHashes: core.slice(0, 10),
    });
    writeRangeEvidence(rangeEvidenceKey("media_1", 44_600, 54_600), {
      frameHashes: core.slice(2, 12),
    });
    writeRangeEvidence(rangeEvidenceKey("media_1", 918_400, 928_400), {
      frameHashes: [
        ...core.slice(7, 12),
        "d0e0f00112233445",
        "e1f1021324354657",
        "f203142536475869",
        "031425364758697a",
        "1425364758697a8b",
      ],
    });
    const cards = galleryCardsFromProject(
      saved,
      readGalleryState("proj_unseen_session_group"),
    );
    expect(cards.map((card) => card.momentId)).toContain("unseen-session-neighbor");
    expect(cards.map((card) => card.momentId)).toContain("unseen-session-late");
    expect(JSON.stringify(saved.moments)).not.toContain("frameHashes");
    clearRangeEvidenceCache();
    sessionStorage.clear();
  });

  it("keeps a short similar slice from clearing a visual conflict", () => {
    const slice = [
      "cccccccccccccccc",
      "dddddddddddddddd",
      "eeeeeeeeeeeeeeee",
      "ffffffffffffffff",
    ];
    const left = candidate({
      id: "unseen-slice-a",
      startMs: 17_250,
      endMs: 27_250,
      title: "Bridge exit",
      transcript: "",
      frameHashes: [
        "1111111111111111",
        "2222222222222222",
        "3333333333333333",
        ...slice,
        "4444444444444444",
        "1212121212121212",
      ],
    });
    const right = candidate({
      id: "unseen-slice-b",
      startMs: 902_750,
      endMs: 912_750,
      title: "Bridge exit",
      transcript: "",
      frameHashes: [
        ...slice,
        "5555555555555555",
        "6666666666666666",
        "7777777777777777",
        "8888888888888888",
        "3434343434343434",
      ],
    });
    expect(visualConflict(left, right)).toBe(true);
    expect(matchHighlightIdentity(left, right).duplicate).toBe(false);
  });

  it("consolidates overlapping unseen footage with slightly different boundaries", () => {
    const frames = [
      "aa11bb22cc33dd44",
      "bb22cc33dd44ee55",
      "cc33dd44ee55ff66",
      "dd44ee55ff667788",
      "ee55ff6677889900",
    ];
    const match = matchHighlightIdentity(
      candidate({
        id: "unseen-overlap-a",
        startMs: 72_000,
        endMs: 82_000,
        title: "Dock clear",
        transcript: "",
        frameHashes: frames,
      }),
      candidate({
        id: "unseen-overlap-b",
        startMs: 74_200,
        endMs: 84_200,
        title: "Dock clear",
        transcript: "",
        frameHashes: frames,
      }),
    );
    expect(match).toEqual({ duplicate: true, reason: "overlapping-window" });
  });

  it("keeps fixture names and expected counts out of production identity logic", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const files = [
      "src/lib/highlightIdentity.ts",
      "src/lib/highlightFrameEvidence.ts",
      "src/lib/highlightDedupe.ts",
      "src/lib/useHighlightRangeEvidence.ts",
      "src/lib/highlightDedupe.ts",
      "src/lib/resultsGallery.ts",
      "src/lib/previewWindow.ts",
      "src/lib/highlightClassification.ts",
      "src-tauri/src/highlight_identity.rs",
    ];
    const forbidden = [
      "proj_b24b8e5874554de6bbe30e20bb08da3b",
      "lf-visual-168000",
      "lf-visual-191000",
      "lf-visual-497000",
      "lf-visual-1094000",
      "lf-visual-1395000",
      "longform-30min",
      "what you mean a door",
      "wide-shield-door",
    ];
    for (const file of files) {
      const source = readFileSync(resolve(process.cwd(), file), "utf8");
      for (const token of forbidden) {
        expect(source.toLowerCase()).not.toContain(token.toLowerCase());
      }
    }
  });
});
