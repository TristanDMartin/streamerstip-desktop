import { describe, expect, it } from "vitest";

import type { Moment, Project } from "../types";
import {
  groupsFromPersistedCanonicalHighlights,
  hasPersistedCanonicalHighlights,
  readCanonicalHighlights,
} from "./canonicalHighlights";
import { consolidateProjectMoments } from "./highlightIdentity";
import {
  applyGalleryDecision,
  galleryCardsFromProject,
  readGalleryState,
  writeGalleryState,
} from "./resultsGallery";
import { homeHighlightCountsFromProject } from "./creatorProjects";
import { pendingHighlightSampleRanges } from "./useHighlightRangeEvidence";

function moment(
  momentId: string,
  startMs: number,
  category = "Recommended",
): Moment {
  return {
    momentId,
    mediaId: "media_unseen",
    startMs,
    endMs: startMs + 8000,
    usableMs: 8000,
    category,
    quote: "A significant visual change is eligible without speech.",
    explanation: "A significant visual change is eligible without speech.",
    previewPath: null,
    scores: {
      hookStrength: 0.6,
      emotion: 0.5,
      clarity: 0.6,
      payoff: 0.5,
      pacing: 0.5,
      standaloneContext: 0.5,
    },
  };
}

function project(partial: Partial<Project> = {}): Project {
  return {
    schemaVersion: 1,
    projectId: "proj_canonical_unseen",
    name: "Canonical unseen",
    ownerId: "owner",
    createdAt: "2026-12-18T00:00:00.000Z",
    updatedAt: "2026-12-18T00:00:00.000Z",
    media: [],
    sequences: [],
    transcript: { mediaId: "media_unseen", segments: [] },
    moments: [
      moment("enc_keep", 12_000),
      moment("enc_copy", 48_000),
      moment("enc_other", 90_000, "Needs Review"),
    ],
    jobs: [],
    actions: [],
    exports: [],
    brandProfile: {},
    tippyContext: { privacyMode: "local_first", versions: [] },
    ...partial,
  };
}

describe("persisted canonical highlights", () => {
  it("displays engine groups without deciding duplicates on load", () => {
    const saved = project({
      canonicalHighlights: {
        schemaVersion: 1,
        groups: [
          {
            representativeId: "enc_keep",
            memberIds: ["enc_keep", "enc_copy"],
            reasons: ["repeated-footage"],
          },
          {
            representativeId: "enc_other",
            memberIds: ["enc_other"],
          },
        ],
      },
    });
    expect(hasPersistedCanonicalHighlights(saved)).toBe(true);
    const groups = consolidateProjectMoments(saved);
    expect(groups.map((group) => group.representative.id)).toEqual([
      "enc_keep",
      "enc_other",
    ]);
    expect(groups[0]?.memberIds).toEqual(["enc_keep", "enc_copy"]);
    const cards = galleryCardsFromProject(saved, readGalleryState(saved.projectId));
    expect(cards.map((card) => card.momentId)).toEqual(["enc_keep", "enc_other"]);
    expect(homeHighlightCountsFromProject(saved)).toEqual({
      recommended: 1,
      needsReview: 1,
      uniqueMoments: 2,
    });
    expect(pendingHighlightSampleRanges(saved, {})).toEqual([]);
  });

  it("falls back to read-time consolidation when the payload is missing or invalid", () => {
    const missing = project();
    expect(readCanonicalHighlights(missing)).toBeNull();
    expect(consolidateProjectMoments(missing)).toHaveLength(3);
    const invalid = project({
      canonicalHighlights: {
        schemaVersion: 1,
        groups: [
          {
            representativeId: "enc_keep",
            memberIds: ["enc_keep", "missing-member"],
          },
        ],
      },
    });
    expect(hasPersistedCanonicalHighlights(invalid)).toBe(false);
    expect(groupsFromPersistedCanonicalHighlights(invalid)).toBeNull();
    expect(consolidateProjectMoments(invalid)).toHaveLength(3);
  });

  it("keeps a moment the engine omitted as its own card", () => {
    const saved = project({
      canonicalHighlights: {
        schemaVersion: 1,
        groups: [
          {
            representativeId: "enc_keep",
            memberIds: ["enc_keep"],
          },
        ],
      },
    });
    expect(
      galleryCardsFromProject(saved, readGalleryState(saved.projectId)).map(
        (card) => card.momentId,
      ),
    ).toEqual(["enc_keep", "enc_copy", "enc_other"]);
  });

  it("keeps a valid saved payload after ingest and restart", () => {
    const ingested = project({
      canonicalHighlights: {
        schemaVersion: 1,
        groups: [
          {
            representativeId: "enc_keep",
            memberIds: ["enc_keep", "enc_copy"],
            reasons: ["repeated-footage"],
          },
          {
            representativeId: "enc_other",
            memberIds: ["enc_other"],
          },
        ],
      },
      exports: [
        {
          exportId: "exp_kept",
          mediaId: "media_unseen",
          path: "exports/kept.mp4",
          createdAt: "2026-12-18T00:00:00.000Z",
          sequenceId: "",
        },
      ],
    });
    writeGalleryState(
      ingested.projectId,
      applyGalleryDecision(readGalleryState(ingested.projectId), "enc_keep", "approved"),
    );
    const restarted = JSON.parse(JSON.stringify(ingested)) as Project;
    expect(readGalleryState(restarted.projectId).decisions.enc_keep).toBe(
      "approved",
    );
    expect(restarted.moments.map((item) => item.momentId)).toEqual([
      "enc_keep",
      "enc_copy",
      "enc_other",
    ]);
    expect(readCanonicalHighlights(restarted)?.groups[0]?.memberIds).toEqual([
      "enc_keep",
      "enc_copy",
    ]);
    expect(hasPersistedCanonicalHighlights(restarted)).toBe(true);
    expect(restarted.exports).toEqual(ingested.exports);
    expect(pendingHighlightSampleRanges(restarted, {})).toEqual([]);
  });

  it("accepts job-prefixed engine ids on saved moments", () => {
    const jobId = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const saved = project({
      canonicalHighlights: {
        schemaVersion: 1,
        groups: [
          {
            representativeId: `enc_job-${jobId}-keep`,
            memberIds: [`enc_job-${jobId}-keep`, `enc_job-${jobId}-copy`],
            reasons: ["repeated-footage"],
          },
          {
            representativeId: `enc_job-${jobId}-other`,
            memberIds: [`enc_job-${jobId}-other`],
          },
        ],
      },
    });
    expect(hasPersistedCanonicalHighlights(saved)).toBe(true);
    expect(readCanonicalHighlights(saved)?.groups[0]?.memberIds).toEqual([
      "enc_keep",
      "enc_copy",
    ]);
    expect(
      galleryCardsFromProject(saved, readGalleryState(saved.projectId)).map(
        (card) => card.momentId,
      ),
    ).toEqual(["enc_keep", "enc_other"]);
    expect(homeHighlightCountsFromProject(saved)).toEqual({
      recommended: 1,
      needsReview: 1,
      uniqueMoments: 2,
    });
    expect(pendingHighlightSampleRanges(saved, {})).toEqual([]);
  });

  it("does not regroup gallery cards from browser session hashes", () => {
    const missing = project();
    expect(readCanonicalHighlights(missing)).toBeNull();
    expect(
      galleryCardsFromProject(missing, readGalleryState(missing.projectId)).map(
        (card) => card.momentId,
      ),
    ).toEqual(["enc_keep", "enc_copy", "enc_other"]);
  });

  it("falls back when a member id is missing without dropping moments", () => {
    const ingested = project({
      canonicalHighlights: {
        schemaVersion: 1,
        groups: [
          {
            representativeId: "enc_keep",
            memberIds: ["enc_keep", "enc_missing"],
          },
        ],
      },
    });
    const restarted = JSON.parse(JSON.stringify(ingested)) as Project;
    expect(restarted.moments).toHaveLength(ingested.moments.length);
    expect(restarted.moments.map((item) => item.momentId)).toEqual(
      ingested.moments.map((item) => item.momentId),
    );
    expect(readCanonicalHighlights(restarted)).toBeNull();
    expect(groupsFromPersistedCanonicalHighlights(restarted)).toBeNull();
    expect(consolidateProjectMoments(restarted)).toHaveLength(
      restarted.moments.length,
    );
  });
});
