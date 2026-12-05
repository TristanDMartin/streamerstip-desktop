import type { LibraryItem } from "../types";

function overlap(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

function iou(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  const shared = overlap(aStart, aEnd, bStart, bEnd);
  if (shared <= 0) return 0;
  const union = (aEnd - aStart) + (bEnd - bStart) - shared;
  return union > 0 ? shared / union : 0;
}

function normalizeTitle(title: string | null | undefined): string {
  return (title ?? "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

function sameMoment(left: LibraryItem, right: LibraryItem): boolean {
  const a = left.encounter;
  const b = right.encounter;
  if (!a || !b) return false;
  if (left.sourcePath.replace(/\\/g, "/").toLowerCase() !== right.sourcePath.replace(/\\/g, "/").toLowerCase()) {
    return false;
  }
  const temporal = iou(a.startSec, a.endSec, b.startSec, b.endSec) >= 0.28
    || overlap(a.startSec, a.endSec, b.startSec, b.endSec) / Math.min(a.endSec - a.startSec, b.endSec - b.startSec) >= 0.55;
  if (!temporal) return false;
  // Near-identical windows are the same moment even when titles differ (e.g. generated fallback titles).
  if (Math.abs(a.startSec - b.startSec) <= 0.35 && Math.abs(a.endSec - b.endSec) <= 0.35) return true;
  const leftTitle = normalizeTitle(left.title || a.title);
  const rightTitle = normalizeTitle(right.title || b.title);
  const generated = /^encounter at /.test(leftTitle) || /^encounter at /.test(rightTitle);
  if (!leftTitle || !rightTitle || generated) return true;
  if (leftTitle === rightTitle) return true;
  const leftTokens = new Set(leftTitle.split(" ").filter((token) => token.length > 2));
  const rightTokens = new Set(rightTitle.split(" ").filter((token) => token.length > 2));
  let shared = 0;
  for (const token of leftTokens) if (rightTokens.has(token)) shared += 1;
  const denom = leftTokens.size + rightTokens.size - shared;
  return denom > 0 ? shared / denom >= 0.34 : false;
}

function rank(item: LibraryItem): number {
  const encounter = item.encounter;
  if (!encounter) return 0;
  const outcome = encounter.outcome === "recommended" ? 3 : encounter.outcome === "needs-review" ? 2 : 1;
  return outcome * 10 + (encounter.confidence ?? 0);
}

/** One canonical highlight card per unique moment for Approvals / AI Highlights lists. */
export function uniqueHighlightItems(items: LibraryItem[]): LibraryItem[] {
  const encounters = items.filter((item) => item.encounter && !item.trashedAt);
  const ordered = [...encounters].sort((left, right) => rank(right) - rank(left));
  const kept: LibraryItem[] = [];
  for (const item of ordered) {
    if (kept.some((existing) => sameMoment(existing, item))) continue;
    kept.push(item);
  }
  return kept.sort((left, right) =>
    (left.encounter?.startSec ?? 0) - (right.encounter?.startSec ?? 0));
}

export interface DuplicateOriginReport {
  canonicalId: string;
  duplicateIds: string[];
  sourcePath: string;
  startSec: number;
  endSec: number;
  note: string;
}

/** Report overlapping library encounters without deleting user files. */
export function reportDuplicateHighlightOrigins(items: LibraryItem[]): DuplicateOriginReport[] {
  const encounters = items.filter((item) => item.encounter && !item.trashedAt);
  const reports: DuplicateOriginReport[] = [];
  const seen = new Set<string>();
  for (const item of encounters) {
    if (seen.has(item.id)) continue;
    const group = encounters.filter((other) => other.id === item.id || sameMoment(item, other));
    if (group.length < 2) continue;
    group.forEach((entry) => seen.add(entry.id));
    const canonical = [...group].sort((left, right) => rank(right) - rank(left))[0];
    reports.push({
      canonicalId: canonical.id,
      duplicateIds: group.filter((entry) => entry.id !== canonical.id).map((entry) => entry.id),
      sourcePath: canonical.sourcePath,
      startSec: canonical.encounter!.startSec,
      endSec: canonical.encounter!.endSec,
      note: "Overlapping same-event detections ingested before universal dedupe. Safe consolidation can hide duplicates; files are not auto-deleted.",
    });
  }
  return reports;
}

/** Group Quick/Social/Full-style exports under their parent encounter id. */
export function exportsForEncounter(items: LibraryItem[], encounterId: string): LibraryItem[] {
  return items.filter((item) =>
    item.kind === "export"
    && !item.trashedAt
    && item.encounterId === encounterId);
}

function encounterKey(id: string | null | undefined): string {
  if (!id) return "";
  return id.startsWith("encounter:") ? id : `encounter:${id}`;
}

function isWholeSourceReview(item: LibraryItem, sourceSpanSec: number): boolean {
  const encounter = item.encounter;
  if (!encounter || sourceSpanSec <= 0) return false;
  const span = encounter.endSec - encounter.startSec;
  return encounter.startSec <= 0.05 && span / sourceSpanSec >= 0.92;
}

/**
 * Canonical media contract for every library surface (AI Highlights, All Videos,
 * folders, favorites, aspect filters). One encounter per unique moment; exports
 * only for those canonical parents. Historical duplicates stay on disk until
 * opt-in consolidation. Trash keeps raw records for restore.
 */
export function uniqueLibraryMediaItems(items: LibraryItem[]): LibraryItem[] {
  const active = items.filter((item) => !item.trashedAt);
  const sourceSpanSec = Math.max(
    0,
    ...active.map((item) => item.encounter?.endSec ?? 0),
    ...active.map((item) => (item.durationMs ?? 0) / 1000),
  );
  const focused = active.filter((item) => item.encounter && !isWholeSourceReview(item, sourceSpanSec));
  const pool = focused.length ? focused.concat(active.filter((item) => !item.encounter)) : active;
  const canonical = uniqueHighlightItems(pool);
  const canonicalKeys = new Set(canonical.map((item) => encounterKey(item.id)));
  const duplicateKeys = new Set(
    reportDuplicateHighlightOrigins(active).flatMap((row) => row.duplicateIds.map(encounterKey)),
  );
  for (const item of active) {
    if (item.encounter && isWholeSourceReview(item, sourceSpanSec) && focused.length) {
      duplicateKeys.add(encounterKey(item.id));
    }
  }
  const media = pool.filter((item) => {
    if (item.encounter) return false;
    if (item.kind !== "export") return true;
    const parent = encounterKey(item.encounterId);
    if (!parent) return true;
    if (duplicateKeys.has(parent)) return false;
    return canonicalKeys.has(parent);
  });
  return [...canonical, ...media];
}

/** Shared contract entry used by every non-trash library filter. */
export function applyCanonicalMediaContract(items: LibraryItem[]): LibraryItem[] {
  return uniqueLibraryMediaItems(items);
}
