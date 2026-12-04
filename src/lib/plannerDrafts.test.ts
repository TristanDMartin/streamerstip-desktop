import { describe, expect, it } from "vitest";
import {
  draftFromApprovedItem,
  draftsFromLibrary,
  failMockSync,
  mergePlannerDrafts,
  queueMockSync,
  recoverMockSync,
} from "./plannerDrafts";
import type { LibraryItem } from "../types";

function item(overrides: Partial<LibraryItem> & { id: string }): LibraryItem {
  return {
    kind: "export",
    title: "Why is it black though?",
    sourcePath: "E:/clips/horizontal.mp4",
    projectId: null,
    mediaId: null,
    width: 1920,
    height: 1080,
    durationMs: 10000,
    favorite: false,
    trashedAt: null,
    createdAt: "2026-12-04T00:00:00.000Z",
    missing: false,
    encounter: {
      id: "local-reaction-0",
      startSec: 0,
      endSec: 10,
      outcome: "recommended",
      reason: "Strong reaction payoff",
      editorial: {
        versions: [
          { id: "quick", label: "Quick Cut", startSec: 8, endSec: 10 },
          { id: "social", label: "Social Cut", startSec: 5, endSec: 10 },
          { id: "full", label: "Full Moment", startSec: 0, endSec: 10 },
        ],
      },
    },
    encounterDecision: {
      decision: "approved",
      version: "social",
      bounds: { startSec: 5, endSec: 10 },
      decidedAt: "2026-12-04T01:00:00.000Z",
    },
    ...overrides,
  };
}

describe("plannerDrafts", () => {
  it("builds non-publishing drafts from approved items only", () => {
    const approved = draftFromApprovedItem(item({ id: "a" }));
    expect(approved?.publishing).toBe("unapproved");
    expect(approved?.approvalRequired).toBe(true);
    expect(approved?.status).toBe("idea");
    expect(approved?.durationSec).toBe(5);
    expect(draftFromApprovedItem(item({ id: "b", encounterDecision: null }))).toBeNull();
  });

  it("dedupes planner entries by draft id", () => {
    const first = draftsFromLibrary([item({ id: "a" })]);
    const second = draftsFromLibrary([item({ id: "a" }), item({ id: "c", encounter: {
      id: "other", startSec: 1, endSec: 8, outcome: "recommended", reason: "x",
    } })]);
    const merged = mergePlannerDrafts(first, second);
    expect(merged).toHaveLength(2);
    expect(new Set(merged.map((draft) => draft.draftId)).size).toBe(2);
  });

  it("supports mocked sync queue, failure, and recovery without publishing", () => {
    const drafts = draftsFromLibrary([item({ id: "a" })]);
    const queued = queueMockSync(drafts);
    expect(queued[0]?.syncState).toBe("queued_mock");
    const failed = failMockSync(queued);
    expect(failed[0]?.syncState).toBe("sync_failed");
    const recovered = recoverMockSync(failed);
    expect(recovered[0]?.syncState).toBe("synced_mock");
    expect(recovered[0]?.publishing).toBe("unapproved");
  });
});
