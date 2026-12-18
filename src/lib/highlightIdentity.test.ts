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
  selectStrongestRepresentative,
  type HighlightIdentityCandidate,
} from "./highlightIdentity";
import { galleryThumbnailCacheKey } from "./galleryThumbnails";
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

  it("consolidates the saved 30-minute Recommended shield beat at read time", () => {
    const job = "01239f271d25802a8750a2472ba80300599ad48b315ffaf1fe94b229d143a12e";
    const ids = [
      ["lf-visual-168000", 164000, 174000, ""],
      ["lf-visual-191000", 187000, 197000, "What you mean a door don't worky?"],
      ["lf-visual-497000", 493000, 503000, ""],
      ["lf-visual-1094000", 1090000, 1100000, "what you mean a door don't worky"],
      ["lf-visual-1395000", 1391000, 1401000, "What you mean a door don't worky"],
    ] as const;
    const moments = ids.flatMap(([suffix, startMs, endMs]) => [
      moment({
        momentId: `enc_job-${job}-${suffix}`,
        startMs,
        endMs,
        usableMs: 10000,
        quote: "A significant visual change is eligible without speech.",
        explanation: "A significant visual change is eligible without speech.",
        previewPath: null,
        scores: {
          hookStrength: 0.5,
          emotion: 0.4,
          clarity: 0.5,
          payoff: 0.425,
          pacing: 0.55,
          standaloneContext: 0.5,
        },
      }),
    ]);
    moments.push(moments[3]!, moments[4]!);
    const saved = {
      ...project(moments, ""),
      projectId: "proj_b24b8e5874554de6bbe30e20bb08da3b",
      media: [
        {
          ...project(moments).media[0]!,
          mediaId: "media_2314a3efb2f6498292b7df8a693012d0",
          originalPath: "E:/Tippy-Test-Media/t3-fixtures/longform-progressive/longform-30min.mp4",
          thumbnailPath: "/derived/thumb.png",
        },
      ],
      transcript: {
        mediaId: "media_2314a3efb2f6498292b7df8a693012d0",
        segments: [
          {
            segmentId: "door-187",
            startMs: 189890,
            endMs: 190910,
            text: "What you mean a door don't worky?",
            speaker: null,
            profanity: false,
          },
          {
            segmentId: "door-493",
            startMs: 490960,
            endMs: 492040,
            text: "What you mean a door don't worky?",
            speaker: null,
            profanity: false,
          },
          {
            segmentId: "door-1090",
            startMs: 1090750,
            endMs: 1092350,
            text: "what you mean a door don't worky",
            speaker: null,
            profanity: false,
          },
          {
            segmentId: "door-1391",
            startMs: 1391590,
            endMs: 1392830,
            text: "What you mean a door don't worky",
            speaker: null,
            profanity: false,
          },
        ],
      },
    };
    saved.moments = saved.moments.map((item) => ({
      ...item,
      mediaId: "media_2314a3efb2f6498292b7df8a693012d0",
    }));
    const beforeRecommended = saved.moments.filter((item) => item.category === "Recommended").length;
    const uniqueBefore = new Set(
      saved.moments
        .filter((item) => item.category === "Recommended")
        .map((item) => item.momentId),
    ).size;
    const cards = galleryCardsFromProject(saved, readGalleryState(saved.projectId));
    const recommended = cards.filter((card) => card.queue === "recommended");
    expect(beforeRecommended).toBe(7);
    expect(uniqueBefore).toBe(5);
    expect(recommended).toHaveLength(1);
    expect(recommended[0]?.momentId).toBe(`enc_job-${job}-lf-visual-1094000`);
    expect(recommended[0]?.momentId).not.toContain("lf-visual-168000");
    expect(homeHighlightCountsFromProject(saved).recommended).toBe(1);
    expect(JSON.stringify(saved.moments.map((item) => item.momentId))).toContain(
      "lf-visual-168000",
    );
    const library = alignLibraryItemsToProjectHighlights(
      applyCanonicalMediaContract([
        ...ids.map(([suffix, startMs, endMs, line]) =>
          encounter(suffix, startMs / 1000, endMs / 1000, `Encounter at ${startMs / 1000}.0s`, {
            id: `encounter:job-${job}-${suffix}`,
            projectId: saved.projectId,
            sourcePath: saved.media[0]!.originalPath,
            encounter: {
              id: `job-${job}-${suffix}`,
              startSec: startMs / 1000,
              endSec: endMs / 1000,
              outcome: "recommended",
              reason: "A significant visual change is eligible without speech.",
              title: `Encounter at ${startMs / 1000}.0s`,
              description: line || "A significant visual change is eligible without speech.",
            },
          }),
        ),
        {
          ...encounter("export-h", 164, 174, "horizontal.mp4"),
          id: "lib_d2ffe56b6acc480f99a5b1f50ac2a074",
          kind: "export",
          encounter: undefined,
          encounterId: `job-${job}-lf-visual-168000`,
          aspect: "horizontal",
        } as LibraryItem,
        {
          ...encounter("export-v", 164, 174, "vertical.mp4"),
          id: "lib_10c7176d7b7a49cc8b074e53142ca391",
          kind: "export",
          encounter: undefined,
          encounterId: `job-${job}-lf-visual-168000`,
          aspect: "vertical",
        } as LibraryItem,
      ]),
      saved,
    );
    expect(library.filter((item) => item.encounter)).toHaveLength(1);
    expect(library.some((item) => item.id === "lib_d2ffe56b6acc480f99a5b1f50ac2a074")).toBe(true);
    expect(library.some((item) => item.id === "lib_10c7176d7b7a49cc8b074e53142ca391")).toBe(true);
    expect(
      library.find((item) => item.id === "lib_d2ffe56b6acc480f99a5b1f50ac2a074")?.encounterId,
    ).toBe(`job-${job}-lf-visual-1094000`);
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
});
