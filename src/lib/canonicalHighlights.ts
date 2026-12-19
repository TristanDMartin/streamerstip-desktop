import type {
  CanonicalHighlightGroup,
  CanonicalHighlights,
  Project,
} from "../types";
import {
  candidateFromMoment,
  type DuplicateReason,
  type HighlightIdentityGroup,
  type RangeEvidenceMap,
} from "./highlightIdentity";

export const CANONICAL_HIGHLIGHTS_SCHEMA_VERSION = 1;

const DUPLICATE_REASONS = new Set<DuplicateReason>([
  "exact",
  "overlapping-window",
  "cross-window",
  "perceptual-similarity",
  "ordered-frame-sequence",
  "audio-transcript",
  "repeated-footage",
  "duplicate-registration",
]);

export function hasPersistedCanonicalHighlights(
  project: Pick<Project, "moments" | "canonicalHighlights">,
): boolean {
  return readCanonicalHighlights(project) != null;
}

export function readCanonicalHighlights(
  project: Pick<Project, "moments" | "canonicalHighlights">,
): CanonicalHighlights | null {
  const raw = project.canonicalHighlights;
  if (!raw || raw.schemaVersion !== CANONICAL_HIGHLIGHTS_SCHEMA_VERSION) {
    return null;
  }
  if (!Array.isArray(raw.groups)) {
    return null;
  }
  if (project.moments.length > 0 && raw.groups.length === 0) {
    return null;
  }
  const momentIds = new Set(project.moments.map((moment) => moment.momentId));
  const seen = new Set<string>();
  const groups: CanonicalHighlightGroup[] = [];
  for (const group of raw.groups) {
    const parsed = parseCanonicalGroup(group, momentIds, seen);
    if (!parsed) {
      return null;
    }
    groups.push(parsed);
  }
  return { schemaVersion: CANONICAL_HIGHLIGHTS_SCHEMA_VERSION, groups };
}

export function libraryRowIdFromEngineMomentId(
  candidateId: string,
): string | null {
  const id = candidateId.trim();
  const rest = id.startsWith("enc_") ? id.slice(4) : id;
  if (!rest.startsWith("job-")) {
    return null;
  }
  const afterJob = rest.slice(4);
  const splitAt = afterJob.indexOf("-");
  if (splitAt < 8) {
    return null;
  }
  const job = afterJob.slice(0, splitAt);
  const row = afterJob.slice(splitAt + 1);
  if (!row || !/^[0-9a-fA-F]+$/.test(job)) {
    return null;
  }
  return row;
}

export function resolveCanonicalMomentId(
  candidateId: string,
  momentIds: Set<string>,
): string | null {
  const id = candidateId.trim();
  if (!id) {
    return null;
  }
  if (momentIds.has(id)) {
    return id;
  }
  const prefixed = id.startsWith("enc_") ? id : `enc_${id}`;
  if (momentIds.has(prefixed)) {
    return prefixed;
  }
  const rowId = libraryRowIdFromEngineMomentId(id);
  if (!rowId) {
    return null;
  }
  if (momentIds.has(rowId)) {
    return rowId;
  }
  const mapped = rowId.startsWith("enc_") ? rowId : `enc_${rowId}`;
  return momentIds.has(mapped) ? mapped : null;
}

export function groupsFromPersistedCanonicalHighlights(
  project: Project,
  flags: {
    decisions?: Record<string, string | null | undefined>;
    edits?: Record<string, unknown>;
  } = {},
  rangeEvidence?: RangeEvidenceMap,
): HighlightIdentityGroup[] | null {
  const canonical = readCanonicalHighlights(project);
  if (!canonical) {
    return null;
  }
  const candidates = new Map(
    project.moments.map((moment) => {
      const candidate = candidateFromMoment(moment, project, rangeEvidence);
      return [
        moment.momentId,
        {
          ...candidate,
          hasDecision: Boolean(flags.decisions?.[moment.momentId]),
          hasEdit: Boolean(flags.edits?.[moment.momentId]),
        },
      ] as const;
    }),
  );
  const grouped = new Set<string>();
  const groups: HighlightIdentityGroup[] = [];
  for (const group of canonical.groups) {
    const members = group.memberIds
      .map((id) => candidates.get(id))
      .filter((candidate): candidate is NonNullable<typeof candidate> => Boolean(candidate));
    const representative =
      candidates.get(group.representativeId) ?? members[0];
    if (!representative || members.length === 0) {
      return null;
    }
    for (const member of members) {
      grouped.add(member.id);
    }
    groups.push({
      identityId: representative.id,
      representative,
      memberIds: members.map((member) => member.id),
      reasons: (group.reasons ?? []).filter((reason): reason is DuplicateReason =>
        DUPLICATE_REASONS.has(reason as DuplicateReason),
      ),
    });
  }
  for (const moment of project.moments) {
    if (grouped.has(moment.momentId)) {
      continue;
    }
    const candidate = candidates.get(moment.momentId);
    if (!candidate) {
      continue;
    }
    groups.push({
      identityId: candidate.id,
      representative: candidate,
      memberIds: [candidate.id],
      reasons: [],
    });
  }
  return groups.sort(
    (left, right) => left.representative.startMs - right.representative.startMs,
  );
}

function parseCanonicalGroup(
  group: CanonicalHighlightGroup,
  momentIds: Set<string>,
  seen: Set<string>,
): CanonicalHighlightGroup | null {
  const representativeId = resolveCanonicalMomentId(
    group?.representativeId ?? "",
    momentIds,
  );
  const rawMemberIds = Array.isArray(group?.memberIds)
    ? group.memberIds.map((id) => String(id).trim()).filter(Boolean)
    : [];
  const memberIds = rawMemberIds
    .map((id) => resolveCanonicalMomentId(id, momentIds))
    .filter((id): id is string => Boolean(id));
  if (!representativeId || memberIds.length === 0) {
    return null;
  }
  if (memberIds.length !== rawMemberIds.length) {
    return null;
  }
  if (!memberIds.includes(representativeId)) {
    return null;
  }
  for (const id of memberIds) {
    if (!momentIds.has(id) || seen.has(id)) {
      return null;
    }
    seen.add(id);
  }
  return {
    representativeId,
    memberIds,
    reasons: Array.isArray(group.reasons) ? group.reasons : null,
    evidence: group.evidence ?? null,
  };
}
