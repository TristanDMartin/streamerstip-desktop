import type { LibraryItem } from "../types";

export const PLANNER_DRAFT_SCHEMA = "tippy.planner-draft.v1" as const;
export const PLANNER_STORAGE_KEY = "tippy.planner-drafts.v1";

export type PlannerSyncState = "local_only" | "queued_mock" | "sync_failed" | "synced_mock";

export interface PlannerDraft {
  schema: typeof PLANNER_DRAFT_SCHEMA;
  draftId: string;
  encounterId: string;
  libraryItemId: string;
  title: string;
  hook: string;
  caption: string;
  category: string;
  status: "idea";
  approvalRequired: true;
  publishing: "unapproved";
  orientation: "horizontal" | "vertical" | "both" | "unknown";
  durationSec: number;
  versionId: string | null;
  queuedAt: string;
  syncState: PlannerSyncState;
  syncNote: string;
}

function orientationOf(item: LibraryItem): PlannerDraft["orientation"] {
  const path = (item.sourcePath ?? item.encounter?.path ?? "").toLowerCase();
  const w = item.width ?? 0;
  const h = item.height ?? 0;
  if (path.includes("horizontal") && path.includes("vertical")) return "both";
  if (path.includes("vertical") || (h > w && h > 0)) return "vertical";
  if (path.includes("horizontal") || (w > h && w > 0)) return "horizontal";
  return "unknown";
}

function durationOf(item: LibraryItem): number {
  const bounds = item.encounterDecision?.bounds ?? item.encounterBounds;
  if (bounds && Number.isFinite(bounds.endSec - bounds.startSec)) {
    return Math.max(0, bounds.endSec - bounds.startSec);
  }
  const encounter = item.encounter;
  if (encounter && Number.isFinite(encounter.endSec - encounter.startSec)) {
    return Math.max(0, encounter.endSec - encounter.startSec);
  }
  return 0;
}

/** Build a non-publishing planner idea from an approved library highlight. */
export function draftFromApprovedItem(item: LibraryItem, at = new Date().toISOString()): PlannerDraft | null {
  const decision = item.encounterDecision;
  if (!decision || decision.decision !== "approved") return null;
  if (!item.encounter || item.trashedAt) return null;
  const encounterId = item.encounter.id;
  const versionId = decision.version ?? null;
  const draftId = `planner:${encounterId}:${versionId ?? "default"}`;
  const title = (item.title || "Approved highlight").slice(0, 120);
  return {
    schema: PLANNER_DRAFT_SCHEMA,
    draftId,
    encounterId,
    libraryItemId: item.id,
    title,
    hook: title,
    caption: item.encounter.reason?.slice(0, 280) ?? "",
    category: item.kind || "other",
    status: "idea",
    approvalRequired: true,
    publishing: "unapproved",
    orientation: orientationOf(item),
    durationSec: durationOf(item),
    versionId,
    queuedAt: decision.decidedAt || at,
    syncState: "local_only",
    syncNote: "Local planner draft only. Approval never publishes. Cloud sync stays mocked until authorized.",
  };
}

export function mergePlannerDrafts(existing: PlannerDraft[], incoming: PlannerDraft[]): PlannerDraft[] {
  const byId = new Map<string, PlannerDraft>();
  for (const draft of existing) byId.set(draft.draftId, draft);
  for (const draft of incoming) {
    const prior = byId.get(draft.draftId);
    byId.set(draft.draftId, prior ? { ...draft, syncState: prior.syncState, syncNote: prior.syncNote, queuedAt: prior.queuedAt } : draft);
  }
  return [...byId.values()].sort((a, b) => b.queuedAt.localeCompare(a.queuedAt));
}

export function draftsFromLibrary(items: LibraryItem[]): PlannerDraft[] {
  return mergePlannerDrafts([], items.map((item) => draftFromApprovedItem(item)).filter((draft): draft is PlannerDraft => Boolean(draft)));
}

export function readStoredDrafts(raw: string | null): PlannerDraft[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is PlannerDraft =>
      Boolean(entry && typeof entry === "object" && entry.schema === PLANNER_DRAFT_SCHEMA && typeof entry.draftId === "string"));
  } catch {
    return [];
  }
}

export function queueMockSync(drafts: PlannerDraft[]): PlannerDraft[] {
  return drafts.map((draft) => ({
    ...draft,
    syncState: "queued_mock" as const,
    syncNote: "Queued for mocked StreamersTip planner sync. No publish and no network upload.",
  }));
}

export function failMockSync(drafts: PlannerDraft[]): PlannerDraft[] {
  return drafts.map((draft) => ({
    ...draft,
    syncState: "sync_failed" as const,
    syncNote: "Mock sync failed. Local drafts preserved. Retry when staging is authorized.",
  }));
}

export function recoverMockSync(drafts: PlannerDraft[]): PlannerDraft[] {
  return drafts.map((draft) => ({
    ...draft,
    syncState: "synced_mock" as const,
    syncNote: "Mock sync recovered locally. Publishing remains blocked until separate authorization.",
  }));
}
