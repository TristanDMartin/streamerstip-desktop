import type { LibraryItem } from "../types";
import {
  CROSS_WINDOW_GAP_MS,
  candidateFromLibraryItem,
  remapDuplicateLibraryExports,
  representativeScore,
  sameLibraryHighlight,
  visualConflict,
} from "./highlightIdentity";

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

function largelyContained(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  const shared = overlap(aStart, aEnd, bStart, bEnd);
  const smaller = Math.min(aEnd - aStart, bEnd - bStart);
  return smaller > 0 && shared / smaller >= 0.65;
}

function sameMoment(left: LibraryItem, right: LibraryItem): boolean {
  const a = left.encounter;
  const b = right.encounter;
  if (!a || !b) return false;
  if (left.sourcePath.replace(/\\/g, "/").toLowerCase() !== right.sourcePath.replace(/\\/g, "/").toLowerCase()) {
    return false;
  }
  const shared = overlap(a.startSec, a.endSec, b.startSec, b.endSec);
  const smaller = Math.min(a.endSec - a.startSec, b.endSec - b.startSec);
  const contained = largelyContained(a.startSec, a.endSec, b.startSec, b.endSec);
  const bothNeedsReview = a.outcome === "needs-review" && b.outcome === "needs-review";
  // DF-86c review UI: nested SigLIP/speech cards and light adjacent needs-review overlaps.
  const temporal = contained
    || iou(a.startSec, a.endSec, b.startSec, b.endSec) >= 0.28
    || (smaller > 0 && shared / smaller >= 0.55)
    || (bothNeedsReview && smaller > 0 && shared / smaller >= 0.4)
    || (bothNeedsReview && iou(a.startSec, a.endSec, b.startSec, b.endSec) >= 0.2)
    || (bothNeedsReview && shared >= 4);
  if (!temporal) return false;
  // Near-identical windows are the same moment even when titles differ (e.g. generated fallback titles).
  if (Math.abs(a.startSec - b.startSec) <= 0.35 && Math.abs(a.endSec - b.endSec) <= 0.35) return true;
  const leftTitle = normalizeTitle(left.title || a.title);
  const rightTitle = normalizeTitle(right.title || b.title);
  const generated = /^encounter at /.test(leftTitle) || /^encounter at /.test(rightTitle);
  if (!leftTitle || !rightTitle || generated) return true;
  if (leftTitle === rightTitle) return true;
  // Nested needs-review extras (SigLIP inside speech) collapse; distinct recommended titles stay.
  if (bothNeedsReview && (contained || shared / Math.max(smaller, 1e-6) >= 0.45)) return true;
  const leftTokens = new Set(leftTitle.split(" ").filter((token) => token.length > 2));
  const rightTokens = new Set(rightTitle.split(" ").filter((token) => token.length > 2));
  let sharedTokens = 0;
  for (const token of leftTokens) if (rightTokens.has(token)) sharedTokens += 1;
  const denom = leftTokens.size + rightTokens.size - sharedTokens;
  if (denom > 0 && sharedTokens / denom >= 0.34) return true;
  // DF-86c adjacent speech: one card's title is quoted in the other's description
  // (e.g. "Wasn't that a door?" inside the black/wait window). Do not use full
  // description Jaccard — flashlight lore text wrongly matches the prior speech card.
  if (bothNeedsReview && shared >= 4) {
    const leftDesc = normalizeTitle(a.description);
    const rightDesc = normalizeTitle(b.description);
    const titleInOther = (title: string, otherTitle: string, otherDesc: string): boolean =>
      title.length >= 8 && (otherTitle.includes(title) || otherDesc.includes(title));
    if (titleInOther(leftTitle, rightTitle, rightDesc) || titleInOther(rightTitle, leftTitle, leftDesc)) {
      return true;
    }
  }
  return false;
}

function rank(item: LibraryItem): number {
  const candidate = candidateFromLibraryItem(item);
  return candidate ? representativeScore(candidate) : 0;
}

function sourceKey(path: string | null | undefined): string {
  return (path ?? "").replace(/\\/g, "/").toLowerCase();
}

function gapSec(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
): number {
  if (aEnd <= bStart) {
    return bStart - aEnd;
  }
  if (bEnd <= aStart) {
    return aStart - bEnd;
  }
  return 0;
}

function hasFrameEvidence(item: LibraryItem): boolean {
  const timeline = item.encounter?.evidenceTimeline;
  if (!timeline?.length) {
    return false;
  }
  return timeline.some(
    (point) =>
      /frame|hash|embed|visual/i.test(point.kind) && point.text.trim().length > 1,
  );
}

function sameCanonicalMoment(left: LibraryItem, right: LibraryItem): boolean {
  const a = left.encounter;
  const b = right.encounter;
  if (!a || !b) {
    return false;
  }
  if (sourceKey(left.sourcePath) !== sourceKey(right.sourcePath)) {
    return false;
  }
  const shared = overlap(a.startSec, a.endSec, b.startSec, b.endSec);
  if (shared > 0) {
    const leftCandidate = candidateFromLibraryItem(left);
    const rightCandidate = candidateFromLibraryItem(right);
    if (
      leftCandidate &&
      rightCandidate &&
      visualConflict(leftCandidate, rightCandidate)
    ) {
      return false;
    }
    return sameMoment(left, right);
  }
  if (
    gapSec(a.startSec, a.endSec, b.startSec, b.endSec) >
      CROSS_WINDOW_GAP_MS / 1000 &&
    (!hasFrameEvidence(left) || !hasFrameEvidence(right))
  ) {
    return false;
  }
  return sameLibraryHighlight(left, right);
}

function groupBySource(items: LibraryItem[]): LibraryItem[][] {
  const groups = new Map<string, LibraryItem[]>();
  for (const item of items) {
    const key = sourceKey(item.sourcePath);
    const group = groups.get(key);
    if (group) {
      group.push(item);
    } else {
      groups.set(key, [item]);
    }
  }
  return [...groups.values()];
}

/** One canonical highlight card per unique moment for Approvals / AI Highlights lists. */
export function uniqueHighlightItems(items: LibraryItem[]): LibraryItem[] {
  const encounters = items.filter((item) => item.encounter && !item.trashedAt);
  const kept: LibraryItem[] = [];
  for (const sourceItems of groupBySource(encounters)) {
    const ordered = [...sourceItems].sort((left, right) => rank(right) - rank(left));
    const sourceKept: LibraryItem[] = [];
    for (const item of ordered) {
      if (sourceKept.some((existing) => sameCanonicalMoment(existing, item))) continue;
      sourceKept.push(item);
    }
    kept.push(...sourceKept);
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
  for (const sourceItems of groupBySource(encounters)) {
    for (const item of sourceItems) {
      if (seen.has(item.id)) continue;
      const group: LibraryItem[] = [item];
      for (const other of sourceItems) {
        if (other.id !== item.id && sameCanonicalMoment(item, other)) {
          group.push(other);
        }
      }
      if (group.length < 2) continue;
      for (const entry of group) {
        seen.add(entry.id);
      }
      const canonical = [...group].sort((left, right) => rank(right) - rank(left))[0];
      reports.push({
        canonicalId: canonical.id,
        duplicateIds: group.filter((entry) => entry.id !== canonical.id).map((entry) => entry.id),
        sourcePath: canonical.sourcePath,
        startSec: canonical.encounter!.startSec,
        endSec: canonical.encounter!.endSec,
        note: "Same-event detections, including repeated footage at distant timestamps, can hide duplicates; files are not auto-deleted.",
      });
    }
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
  const reports = reportDuplicateHighlightOrigins(active);
  const duplicateToCanonical = new Map<string, string>();
  for (const row of reports) {
    for (const duplicateId of row.duplicateIds) {
      duplicateToCanonical.set(encounterKey(duplicateId), encounterKey(row.canonicalId));
    }
  }
  for (const item of active) {
    if (item.encounter && isWholeSourceReview(item, sourceSpanSec) && focused.length) {
      const owner = canonical.find((entry) => sameCanonicalMoment(entry, item) || entry.id === item.id);
      if (owner) {
        duplicateToCanonical.set(encounterKey(item.id), encounterKey(owner.id));
      }
    }
  }
  const remapped = remapDuplicateLibraryExports(pool, canonicalKeys, duplicateToCanonical);
  const media = remapped.filter((item) => {
    if (item.encounter) return false;
    if (item.kind !== "export") return true;
    const parent = encounterKey(item.encounterId);
    if (!parent) return true;
    return canonicalKeys.has(parent);
  });
  return [...canonical, ...media];
}

/** Shared contract entry used by every non-trash library filter. */
export function applyCanonicalMediaContract(items: LibraryItem[]): LibraryItem[] {
  return uniqueLibraryMediaItems(items);
}
