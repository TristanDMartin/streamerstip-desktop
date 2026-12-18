import type {
  LibraryItem,
  Moment,
  MomentScores,
  Project,
  TranscriptSegment,
} from "../types";
import { isCreatorClipTitle } from "./highlightClassification";
import {
  audioSignatureFromWaveform,
  rangeEvidenceKey,
  readRangeEvidence,
} from "./highlightFrameEvidence";

export const NEAR_WINDOW_MS = 350;
export const CROSS_WINDOW_GAP_MS = 1200;
export const DURATION_SIMILARITY = 0.82;
export const TRANSCRIPT_SIMILARITY = 0.72;
export const FRAME_SEQUENCE_SIMILARITY = 0.9;
export const MOTION_SIMILARITY = 0.75;
export const ALIGNED_FRAME_FLOOR = 0.8;
export const MIN_ALIGN_OVERLAP = 4;
export const MIN_ALIGN_COVERAGE = 0.5;
export const EMBEDDING_SIMILARITY = 0.92;
export const TITLE_SIMILARITY = 0.34;
export const STATIC_MOTION = 0.08;

export type DuplicateReason =
  | "exact"
  | "overlapping-window"
  | "cross-window"
  | "perceptual-similarity"
  | "ordered-frame-sequence"
  | "audio-transcript"
  | "repeated-footage"
  | "duplicate-registration";

export interface HighlightIdentityEvidence {
  frameHashes?: string[] | null;
  audioSignature?: string | null;
  visualEmbedding?: number[] | null;
}

export interface HighlightIdentityCandidate {
  id: string;
  mediaId: string;
  sourcePath?: string | null;
  startMs: number;
  endMs: number;
  title?: string | null;
  quote?: string | null;
  explanation?: string | null;
  description?: string | null;
  transcript?: string | null;
  audioSignature?: string | null;
  frameHashes?: string[] | null;
  visualEmbedding?: number[] | null;
  uniquePreviewPath?: string | null;
  evidenceSequence?: string[] | null;
  outcome?: string | null;
  confidence?: number | null;
  scores?: MomentScores | null;
  speechMs?: number | null;
  adjacentTranscript?: string | null;
  hasDecision?: boolean;
  hasEdit?: boolean;
}

const ADJACENT_SPEECH_MS = 2500;

export type RangeEvidenceMap = Record<string, HighlightIdentityEvidence>;

export interface HighlightIdentityGroup {
  identityId: string;
  representative: HighlightIdentityCandidate;
  memberIds: string[];
  reasons: DuplicateReason[];
}

export interface DuplicateMatch {
  duplicate: boolean;
  reason: DuplicateReason | null;
}

function overlapMs(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

function durationMs(candidate: HighlightIdentityCandidate): number {
  return Math.max(0, candidate.endMs - candidate.startMs);
}

function normalizeSource(path: string | null | undefined): string {
  return (path ?? "").replace(/\\/g, "/").toLowerCase();
}

function normalizeText(value: string | null | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokens(value: string): string[] {
  return normalizeText(value)
    .split(" ")
    .filter((token) => token.length > 2);
}

function jaccard(left: string, right: string): number {
  const a = new Set(tokens(left));
  const b = new Set(tokens(right));
  if (!a.size || !b.size) {
    return 0;
  }
  let shared = 0;
  for (const token of a) {
    if (b.has(token)) {
      shared += 1;
    }
  }
  return shared / (a.size + b.size - shared);
}

function isGenericIdentityText(value: string | null | undefined): boolean {
  const text = value?.trim() ?? "";
  if (!text) {
    return true;
  }
  return !isCreatorClipTitle(text);
}

function creatorText(candidate: HighlightIdentityCandidate): string {
  const parts = [
    candidate.quote,
    candidate.title,
    candidate.description,
    candidate.explanation,
  ];
  for (const part of parts) {
    if (part && isCreatorClipTitle(part)) {
      return part.trim();
    }
  }
  return "";
}

function similarDuration(left: HighlightIdentityCandidate, right: HighlightIdentityCandidate): boolean {
  const a = durationMs(left);
  const b = durationMs(right);
  const longer = Math.max(a, b);
  if (longer <= 0) {
    return false;
  }
  return Math.min(a, b) / longer >= DURATION_SIMILARITY;
}

function sameMedia(left: HighlightIdentityCandidate, right: HighlightIdentityCandidate): boolean {
  if (left.mediaId && right.mediaId && left.mediaId === right.mediaId) {
    return true;
  }
  const leftSource = normalizeSource(left.sourcePath);
  const rightSource = normalizeSource(right.sourcePath);
  return Boolean(leftSource) && leftSource === rightSource;
}

function nearIdenticalWindow(left: HighlightIdentityCandidate, right: HighlightIdentityCandidate): boolean {
  return (
    Math.abs(left.startMs - right.startMs) <= NEAR_WINDOW_MS &&
    Math.abs(left.endMs - right.endMs) <= NEAR_WINDOW_MS
  );
}

function temporalOverlap(left: HighlightIdentityCandidate, right: HighlightIdentityCandidate): number {
  return overlapMs(left.startMs, left.endMs, right.startMs, right.endMs);
}

function gapMs(left: HighlightIdentityCandidate, right: HighlightIdentityCandidate): number {
  if (left.endMs <= right.startMs) {
    return right.startMs - left.endMs;
  }
  if (right.endMs <= left.startMs) {
    return left.startMs - right.endMs;
  }
  return 0;
}

const HEX_NIBBLE_BITS = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];

function hexNibble(code: number): number {
  if (code >= 48 && code <= 57) {
    return code - 48;
  }
  if (code >= 97 && code <= 102) {
    return code - 87;
  }
  if (code >= 65 && code <= 70) {
    return code - 55;
  }
  return -1;
}

function hammingRatio(left: string, right: string): number {
  if (!left || !right) {
    return 0;
  }
  if (left === right) {
    return 1;
  }
  if (left.length !== right.length) {
    return 0;
  }
  let bits = 0;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) {
    const leftNibble = hexNibble(left.charCodeAt(i));
    const rightNibble = hexNibble(right.charCodeAt(i));
    if (leftNibble < 0 || rightNibble < 0) {
      return 0;
    }
    bits += 4;
    diff += HEX_NIBBLE_BITS[leftNibble ^ rightNibble]!;
  }
  return bits ? 1 - diff / bits : 0;
}

export function orderedSequenceSimilarity(
  left: string[] | null | undefined,
  right: string[] | null | undefined,
): number {
  if (!left?.length || !right?.length) {
    return 0;
  }
  const length = Math.max(left.length, right.length);
  let score = 0;
  for (let i = 0; i < Math.min(left.length, right.length); i += 1) {
    score += hammingRatio(left[i]!, right[i]!);
  }
  return score / length;
}

export function sequenceMotion(hashes: string[] | null | undefined): number {
  if (!hashes || hashes.length < 2) {
    return 0;
  }
  let total = 0;
  for (let i = 1; i < hashes.length; i += 1) {
    total += 1 - hammingRatio(hashes[i - 1]!, hashes[i]!);
  }
  return total / (hashes.length - 1);
}

function staticSequence(hashes: string[] | null | undefined): boolean {
  return Boolean(hashes?.length) && sequenceMotion(hashes) < STATIC_MOTION;
}

function motionSimilarity(
  left: string[] | null | undefined,
  right: string[] | null | undefined,
): number {
  if (!left?.length || !right?.length) {
    return 0;
  }
  if (left.length < 2 || right.length < 2) {
    return orderedSequenceSimilarity(left, right);
  }
  const steps = Math.min(left.length, right.length) - 1;
  let score = 0;
  for (let i = 1; i <= steps; i += 1) {
    const leftMotion = 1 - hammingRatio(left[i - 1]!, left[i]!);
    const rightMotion = 1 - hammingRatio(right[i - 1]!, right[i]!);
    score += 1 - Math.abs(leftMotion - rightMotion);
  }
  return score / steps;
}

export function embeddingSimilarity(
  left: number[] | null | undefined,
  right: number[] | null | undefined,
): number {
  if (!left?.length || !right?.length || left.length !== right.length) {
    return 0;
  }
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let i = 0; i < left.length; i += 1) {
    dot += left[i]! * right[i]!;
    leftNorm += left[i]! * left[i]!;
    rightNorm += right[i]! * right[i]!;
  }
  if (!leftNorm || !rightNorm) {
    return 0;
  }
  return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
}

function visualSequence(
  candidate: HighlightIdentityCandidate,
): string[] | null {
  if (candidate.frameHashes?.length) {
    return candidate.frameHashes;
  }
  return candidate.evidenceSequence?.length ? candidate.evidenceSequence : null;
}

export function visualConflict(
  left: HighlightIdentityCandidate,
  right: HighlightIdentityCandidate,
): boolean {
  const leftFrames = visualSequence(left);
  const rightFrames = visualSequence(right);
  if (leftFrames?.length && rightFrames?.length) {
    return orderedSequenceSimilarity(leftFrames, rightFrames) < 0.55;
  }
  const embeddings = embeddingSimilarity(left.visualEmbedding, right.visualEmbedding);
  if (left.visualEmbedding?.length && right.visualEmbedding?.length) {
    return embeddings < 0.7;
  }
  return false;
}

function transcriptText(candidate: HighlightIdentityCandidate): string {
  return (candidate.transcript ?? "").trim();
}

function distinctiveSpeech(candidate: HighlightIdentityCandidate): boolean {
  const text = transcriptText(candidate);
  return Boolean(text) && isCreatorClipTitle(text) && tokens(text).length >= 3;
}

function adjacentSpeechJoinsSilentBeat(
  left: HighlightIdentityCandidate,
  right: HighlightIdentityCandidate,
): boolean {
  if (!similarDuration(left, right)) {
    return false;
  }
  const silent = !transcriptText(left) ? left : !transcriptText(right) ? right : null;
  const spoken = silent === left ? right : silent === right ? left : null;
  if (!silent || !spoken || !distinctiveSpeech(spoken)) {
    return false;
  }
  if (visualConflict(left, right)) {
    return false;
  }
  const audio = audioMatch(left, right);
  const visual = orderedSequenceSimilarity(visualSequence(left), visualSequence(right));
  const embeddings = embeddingSimilarity(left.visualEmbedding, right.visualEmbedding);
  if (visual < 0.75 && !audio && embeddings < EMBEDDING_SIMILARITY) {
    return false;
  }
  const adjacent = silent.adjacentTranscript ?? "";
  return Boolean(adjacent) && jaccard(adjacent, transcriptText(spoken)) >= TRANSCRIPT_SIMILARITY;
}

function transcriptSimilarity(left: HighlightIdentityCandidate, right: HighlightIdentityCandidate): number {
  const a = transcriptText(left);
  const b = transcriptText(right);
  if (!a || !b) {
    return 0;
  }
  if (normalizeText(a) === normalizeText(b)) {
    return 1;
  }
  return jaccard(a, b);
}

function titleSimilarity(left: HighlightIdentityCandidate, right: HighlightIdentityCandidate): number {
  const a = creatorText(left);
  const b = creatorText(right);
  if (!a || !b) {
    return 0;
  }
  if (normalizeText(a) === normalizeText(b)) {
    return 1;
  }
  return jaccard(a, b);
}

function distinctCreatorEvents(left: HighlightIdentityCandidate, right: HighlightIdentityCandidate): boolean {
  const leftTitle = creatorText(left);
  const rightTitle = creatorText(right);
  if (!leftTitle || !rightTitle) {
    return false;
  }
  if (titleSimilarity(left, right) >= TITLE_SIMILARITY) {
    return false;
  }
  if (sequenceVisualMatch(visualSequence(left), visualSequence(right))) {
    return false;
  }
  return true;
}

function normalizeStillPath(path: string | null | undefined): string {
  return (path ?? "").trim().replace(/\\/g, "/").toLowerCase();
}

function isSharedRecordingStill(
  path: string | null | undefined,
  mediaThumbnailPath: string | null | undefined,
): boolean {
  const still = normalizeStillPath(path);
  const shared = normalizeStillPath(mediaThumbnailPath);
  return Boolean(still) && Boolean(shared) && still === shared;
}

function audioMatch(left: HighlightIdentityCandidate, right: HighlightIdentityCandidate): boolean {
  const a = (left.audioSignature ?? "").trim();
  const b = (right.audioSignature ?? "").trim();
  return Boolean(a) && a === b;
}

function minPairSimilarity(
  left: string[],
  right: string[],
): number {
  const length = Math.min(left.length, right.length);
  if (!length) {
    return 0;
  }
  let lowest = 1;
  for (let i = 0; i < length; i += 1) {
    lowest = Math.min(lowest, hammingRatio(left[i]!, right[i]!));
  }
  return lowest;
}

function alignedSequenceSlices(
  left: string[],
  right: string[],
  offset: number,
): { left: string[]; right: string[] } | null {
  const leftSlice = offset > 0 ? left.slice(offset) : left;
  const rightSlice = offset < 0 ? right.slice(-offset) : right;
  const overlap = Math.min(leftSlice.length, rightSlice.length);
  if (overlap < MIN_ALIGN_OVERLAP) {
    return null;
  }
  return {
    left: leftSlice.slice(0, overlap),
    right: rightSlice.slice(0, overlap),
  };
}

function contextAgrees(
  left: string[],
  right: string[],
  fromEnd: boolean,
): boolean {
  const length = Math.min(left.length, right.length);
  if (!length) {
    return false;
  }
  const leftContext = fromEnd ? left.slice(-length) : left.slice(0, length);
  const rightContext = fromEnd ? right.slice(-length) : right.slice(0, length);
  return orderedSequenceSimilarity(leftContext, rightContext) >= FRAME_SEQUENCE_SIMILARITY;
}

function staticOverlapSurroundingsAgree(
  left: string[],
  right: string[],
  offset: number,
  overlap: number,
): boolean {
  const leftStart = offset > 0 ? offset : 0;
  const rightStart = offset < 0 ? -offset : 0;
  const leftPrefix = left.slice(0, leftStart);
  const rightPrefix = right.slice(0, rightStart);
  const leftSuffix = left.slice(leftStart + overlap);
  const rightSuffix = right.slice(rightStart + overlap);
  if (leftPrefix.length && rightPrefix.length && !contextAgrees(leftPrefix, rightPrefix, true)) {
    return false;
  }
  if (leftSuffix.length && rightSuffix.length && !contextAgrees(leftSuffix, rightSuffix, false)) {
    return false;
  }
  if (
    (leftPrefix.length > 0 && rightPrefix.length > 0) ||
    (leftSuffix.length > 0 && rightSuffix.length > 0)
  ) {
    return true;
  }
  const leftEndsOnHold =
    leftPrefix.length > 0 &&
    leftSuffix.length === 0 &&
    rightPrefix.length === 0 &&
    rightSuffix.length > 0;
  const rightEndsOnHold =
    rightPrefix.length > 0 &&
    rightSuffix.length === 0 &&
    leftPrefix.length === 0 &&
    leftSuffix.length > 0;
  return leftEndsOnHold || rightEndsOnHold;
}

function alignedSequenceMatch(
  left: string[] | null | undefined,
  right: string[] | null | undefined,
): boolean {
  if (!left?.length || !right?.length) {
    return false;
  }
  const maxOffset = Math.max(left.length, right.length) - MIN_ALIGN_OVERLAP;
  for (let offset = -maxOffset; offset <= maxOffset; offset += 1) {
    if (offset === 0) {
      continue;
    }
    const slices = alignedSequenceSlices(left, right, offset);
    if (!slices) {
      continue;
    }
    for (
      let overlap = slices.left.length;
      overlap >= MIN_ALIGN_OVERLAP;
      overlap -= 1
    ) {
      const coverage = overlap / Math.min(left.length, right.length);
      if (coverage < MIN_ALIGN_COVERAGE) {
        break;
      }
      const leftSlice = slices.left.slice(0, overlap);
      const rightSlice = slices.right.slice(0, overlap);
      const frames = orderedSequenceSimilarity(leftSlice, rightSlice);
      const motion = motionSimilarity(leftSlice, rightSlice);
      if (
        frames < FRAME_SEQUENCE_SIMILARITY ||
        motion < MOTION_SIMILARITY ||
        minPairSimilarity(leftSlice, rightSlice) < ALIGNED_FRAME_FLOOR
      ) {
        continue;
      }
      if (
        staticSequence(leftSlice) &&
        staticSequence(rightSlice) &&
        !staticOverlapSurroundingsAgree(left, right, offset, overlap)
      ) {
        continue;
      }
      return true;
    }
  }
  return false;
}

function sequenceVisualMatch(
  left: string[] | null | undefined,
  right: string[] | null | undefined,
): boolean {
  if (!left?.length || !right?.length) {
    return false;
  }
  const frames = orderedSequenceSimilarity(left, right);
  const motion = motionSimilarity(left, right);
  if (frames >= FRAME_SEQUENCE_SIMILARITY && motion >= MOTION_SIMILARITY) {
    return true;
  }
  return alignedSequenceMatch(left, right);
}

function orderedMotionMatch(
  left: HighlightIdentityCandidate,
  right: HighlightIdentityCandidate,
): boolean {
  const leftFrames = visualSequence(left);
  const rightFrames = visualSequence(right);
  if (!sequenceVisualMatch(leftFrames, rightFrames)) {
    return false;
  }
  if (staticSequence(leftFrames) && staticSequence(rightFrames)) {
    return audioMatch(left, right);
  }
  return true;
}

function contentEvidence(left: HighlightIdentityCandidate, right: HighlightIdentityCandidate): DuplicateReason | null {
  if (orderedMotionMatch(left, right)) {
    return "ordered-frame-sequence";
  }
  if (visualConflict(left, right)) {
    return null;
  }
  const frames = orderedSequenceSimilarity(visualSequence(left), visualSequence(right));
  const speech = transcriptSimilarity(left, right);
  const audio = audioMatch(left, right);
  const embeddings = embeddingSimilarity(left.visualEmbedding, right.visualEmbedding);
  const visualAgrees =
    frames >= 0.75 || embeddings >= EMBEDDING_SIMILARITY;
  if (speech >= TRANSCRIPT_SIMILARITY && (audio || visualAgrees)) {
    return "audio-transcript";
  }
  if (adjacentSpeechJoinsSilentBeat(left, right)) {
    return "repeated-footage";
  }
  if (audio && visualAgrees && similarDuration(left, right)) {
    return "audio-transcript";
  }
  if (
    embeddings >= EMBEDDING_SIMILARITY &&
    similarDuration(left, right) &&
    (audio || speech >= TRANSCRIPT_SIMILARITY || frames >= 0.75)
  ) {
    return "perceptual-similarity";
  }
  return null;
}

function overlappingContent(
  left: HighlightIdentityCandidate,
  right: HighlightIdentityCandidate,
  contained: boolean,
): boolean {
  if (nearIdenticalWindow(left, right)) {
    return !distinctCreatorEvents(left, right);
  }
  if (contentEvidence(left, right) != null && !distinctCreatorEvents(left, right)) {
    return true;
  }
  if (!contained) {
    return false;
  }
  if (titleSimilarity(left, right) >= TITLE_SIMILARITY) {
    return true;
  }
  return isGenericIdentityText(creatorText(left)) || isGenericIdentityText(creatorText(right));
}

export function matchHighlightIdentity(
  left: HighlightIdentityCandidate,
  right: HighlightIdentityCandidate,
): DuplicateMatch {
  if (left.id && left.id === right.id) {
    return { duplicate: true, reason: "exact" };
  }
  if (!sameMedia(left, right)) {
    return { duplicate: false, reason: null };
  }
  if (
    left.startMs === right.startMs &&
    left.endMs === right.endMs &&
    contentEvidence(left, right) != null
  ) {
    return { duplicate: true, reason: "exact" };
  }
  const shared = temporalOverlap(left, right);
  if (nearIdenticalWindow(left, right) && overlappingContent(left, right, true)) {
    return { duplicate: true, reason: "overlapping-window" };
  }
  if (shared > 0) {
    const smaller = Math.min(durationMs(left), durationMs(right));
    const contained = smaller > 0 && shared / smaller >= 0.85;
    const union = durationMs(left) + durationMs(right) - shared;
    const iou = union > 0 ? shared / union : 0;
    if ((contained || iou >= 0.72) && overlappingContent(left, right, contained)) {
      return { duplicate: true, reason: "overlapping-window" };
    }
    if (
      orderedMotionMatch(left, right) &&
      !distinctCreatorEvents(left, right)
    ) {
      return { duplicate: true, reason: "overlapping-window" };
    }
    return { duplicate: false, reason: null };
  }
  const gap = gapMs(left, right);
  if (gap > 0 && gap <= CROSS_WINDOW_GAP_MS && similarDuration(left, right)) {
    const evidence = contentEvidence(left, right);
    if (evidence && !distinctCreatorEvents(left, right)) {
      return { duplicate: true, reason: "cross-window" };
    }
  }
  if (gap > CROSS_WINDOW_GAP_MS && similarDuration(left, right)) {
    if (!canMatchDistantFootage(left) || !canMatchDistantFootage(right)) {
      return { duplicate: false, reason: null };
    }
    if (distinctCreatorEvents(left, right)) {
      return { duplicate: false, reason: null };
    }
    if (orderedMotionMatch(left, right)) {
      return { duplicate: true, reason: "repeated-footage" };
    }
    if (visualConflict(left, right)) {
      return { duplicate: false, reason: null };
    }
    const embeddings = embeddingSimilarity(left.visualEmbedding, right.visualEmbedding);
    const frames = orderedSequenceSimilarity(visualSequence(left), visualSequence(right));
    const speech = transcriptSimilarity(left, right);
    const audio = audioMatch(left, right);
    if (
      embeddings >= EMBEDDING_SIMILARITY &&
      (audio || speech >= TRANSCRIPT_SIMILARITY || frames >= 0.75)
    ) {
      return { duplicate: true, reason: "perceptual-similarity" };
    }
  }
  return { duplicate: false, reason: null };
}

export function representativeScore(candidate: HighlightIdentityCandidate): number {
  const scores = candidate.scores;
  const hook = scores?.hookStrength ?? candidate.confidence ?? 0.5;
  const payoff = scores?.payoff ?? candidate.confidence ?? 0.5;
  const reaction = scores?.emotion ?? candidate.confidence ?? 0.4;
  const pacing = scores?.pacing ?? 0.5;
  const clarity = scores?.clarity ?? candidate.confidence ?? 0.5;
  const context = scores?.standaloneContext ?? candidate.confidence ?? 0.5;
  const confidence = candidate.confidence ?? 0.5;
  const outcome =
    candidate.outcome === "recommended" || candidate.outcome === "Recommended"
      ? 0.8
      : candidate.outcome === "needs-review" || candidate.outcome === "Needs Review"
        ? 0.3
        : 0;
  const decision = candidate.hasDecision ? 4 : 0;
  const edit = candidate.hasEdit ? 3 : 0;
  const speechMs = Math.max(0, candidate.speechMs ?? 0);
  const speech = speechMs > 0 ? 1.8 + Math.min(speechMs, 4000) / 4000 : 0;
  return (
    hook * 2.2 +
    payoff * 2 +
    reaction * 1.6 +
    pacing * 1.1 +
    clarity +
    context +
    confidence * 1.4 +
    outcome +
    decision +
    edit +
    speech
  );
}

export function selectStrongestRepresentative(
  group: HighlightIdentityCandidate[],
): HighlightIdentityCandidate {
  return [...group].sort((left, right) => {
    const score = representativeScore(right) - representativeScore(left);
    if (Math.abs(score) > 1e-9) {
      return score;
    }
    return left.id.localeCompare(right.id);
  })[0]!;
}

export function consolidateHighlightCandidates(
  candidates: HighlightIdentityCandidate[],
): HighlightIdentityGroup[] {
  const remaining = [...candidates];
  const groups: HighlightIdentityGroup[] = [];
  while (remaining.length) {
    const seed = remaining.shift()!;
    const members = [seed];
    const reasons: DuplicateReason[] = [];
    for (let i = remaining.length - 1; i >= 0; i -= 1) {
      const other = remaining[i]!;
      const match = members
        .map((member) => matchHighlightIdentity(member, other))
        .find((row) => row.duplicate);
      if (!match?.duplicate || !match.reason) {
        continue;
      }
      members.push(other);
      reasons.push(match.reason);
      remaining.splice(i, 1);
    }
    const representative = selectStrongestRepresentative(members);
    groups.push({
      identityId: representative.id,
      representative,
      memberIds: members.map((member) => member.id),
      reasons,
    });
  }
  return groups.sort(
    (left, right) => left.representative.startMs - right.representative.startMs,
  );
}

export function transcriptForWindow(
  segments: TranscriptSegment[],
  startMs: number,
  endMs: number,
): string {
  return segments
    .filter((segment) => segment.endMs > startMs && segment.startMs < endMs)
    .map((segment) => segment.text.trim())
    .filter(Boolean)
    .join(" ");
}

export function speechCoverageMs(
  segments: TranscriptSegment[],
  startMs: number,
  endMs: number,
): number {
  return segments.reduce((total, segment) => {
    const start = Math.max(startMs, segment.startMs);
    const end = Math.min(endMs, segment.endMs);
    return total + Math.max(0, end - start);
  }, 0);
}

function adjacentTranscript(
  segments: TranscriptSegment[],
  startMs: number,
  endMs: number,
): string {
  return transcriptForWindow(
    segments,
    Math.max(0, startMs - ADJACENT_SPEECH_MS),
    startMs,
  ) || transcriptForWindow(segments, endMs, endMs + ADJACENT_SPEECH_MS);
}

function uniquePreview(
  path: string | null | undefined,
  sharedStill: string | null | undefined,
): string | null {
  if (!path?.trim() || isSharedRecordingStill(path, sharedStill)) {
    return null;
  }
  return path.trim();
}

function sampledEvidence(
  moment: Moment,
  rangeEvidence: RangeEvidenceMap | undefined,
): HighlightIdentityEvidence | undefined {
  const key = rangeEvidenceKey(moment.mediaId, moment.startMs, moment.endMs);
  return rangeEvidence?.[key] ?? readRangeEvidence(key) ?? undefined;
}

function mediaAudioSignature(
  media: Project["media"][number] | null,
  startMs: number,
  endMs: number,
): string | null {
  if (!media?.waveform?.length || !media.probe?.durationMs) {
    return null;
  }
  return audioSignatureFromWaveform(
    media.waveform,
    media.probe.durationMs,
    startMs,
    endMs,
  );
}

export function candidateFromMoment(
  moment: Moment,
  project: Project,
  rangeEvidence?: RangeEvidenceMap,
): HighlightIdentityCandidate {
  const media = project.media.find((item) => item.mediaId === moment.mediaId) ?? project.media[0] ?? null;
  const stored = moment.identityEvidence ?? undefined;
  const sampled = sampledEvidence(moment, rangeEvidence);
  const segments = project.transcript?.segments ?? [];
  const transcript = transcriptForWindow(segments, moment.startMs, moment.endMs);
  return {
    id: moment.momentId,
    mediaId: moment.mediaId,
    sourcePath: media?.originalPath ?? null,
    startMs: moment.startMs,
    endMs: moment.endMs,
    title: moment.quote,
    quote: moment.quote,
    explanation: moment.explanation,
    transcript,
    adjacentTranscript: transcript
      ? ""
      : adjacentTranscript(segments, moment.startMs, moment.endMs),
    audioSignature:
      stored?.audioSignature ??
      sampled?.audioSignature ??
      mediaAudioSignature(media, moment.startMs, moment.endMs),
    frameHashes: stored?.frameHashes ?? sampled?.frameHashes ?? null,
    visualEmbedding: stored?.visualEmbedding ?? sampled?.visualEmbedding ?? null,
    uniquePreviewPath: uniquePreview(moment.previewPath, media?.thumbnailPath),
    outcome: moment.category,
    confidence: moment.scores?.payoff ?? null,
    scores: moment.scores,
    speechMs: speechCoverageMs(segments, moment.startMs, moment.endMs),
  };
}

const libraryCandidateCache = new WeakMap<
  LibraryItem,
  {
    encounter: NonNullable<LibraryItem["encounter"]>;
    evidenceTimeline: NonNullable<LibraryItem["encounter"]>["evidenceTimeline"];
    title: string;
    sourcePath: string;
    mediaId: string | null | undefined;
    decision: LibraryItem["encounterDecision"];
    candidate: HighlightIdentityCandidate;
  }
>();

export function candidateFromLibraryItem(item: LibraryItem): HighlightIdentityCandidate | null {
  const encounter = item.encounter;
  if (!encounter) {
    return null;
  }
  const cached = libraryCandidateCache.get(item);
  if (
    cached &&
    cached.encounter === encounter &&
    cached.evidenceTimeline === encounter.evidenceTimeline &&
    cached.title === item.title &&
    cached.sourcePath === item.sourcePath &&
    cached.mediaId === item.mediaId &&
    cached.decision === item.encounterDecision
  ) {
    return cached.candidate;
  }
  const evidenceSequence = (encounter.evidenceTimeline ?? [])
    .filter((point) => /frame|hash|embed|visual/i.test(point.kind))
    .map((point) => point.text.trim())
    .filter((value) => value.length > 1);
  const candidate: HighlightIdentityCandidate = {
    id: item.id,
    mediaId: item.mediaId ?? item.sourcePath,
    sourcePath: item.sourcePath,
    startMs: Math.round(encounter.startSec * 1000),
    endMs: Math.round(encounter.endSec * 1000),
    title: item.title || encounter.title,
    quote: encounter.title,
    explanation: encounter.reason,
    description: encounter.description,
    transcript: encounter.description ?? null,
    evidenceSequence: evidenceSequence.length ? evidenceSequence : null,
    uniquePreviewPath: null,
    outcome: encounter.outcome,
    confidence: encounter.confidence ?? null,
    hasDecision: Boolean(item.encounterDecision),
    frameHashes: evidenceSequence.length ? evidenceSequence : null,
    visualEmbedding: null,
    speechMs: distinctiveSpeech({
      id: item.id,
      mediaId: item.mediaId ?? item.sourcePath,
      startMs: 0,
      endMs: 1,
      transcript: encounter.description ?? encounter.title ?? item.title,
    })
      ? 1
      : 0,
  };
  libraryCandidateCache.set(item, {
    encounter,
    evidenceTimeline: encounter.evidenceTimeline,
    title: item.title,
    sourcePath: item.sourcePath,
    mediaId: item.mediaId,
    decision: item.encounterDecision,
    candidate,
  });
  return candidate;
}

function canMatchDistantFootage(
  candidate: HighlightIdentityCandidate,
): boolean {
  return Boolean(
    visualSequence(candidate)?.length || candidate.visualEmbedding?.length,
  );
}

export function sameLibraryHighlight(left: LibraryItem, right: LibraryItem): boolean {
  const a = candidateFromLibraryItem(left);
  const b = candidateFromLibraryItem(right);
  if (!a || !b) {
    return false;
  }
  return matchHighlightIdentity(a, b).duplicate;
}

export function consolidateProjectMoments(
  project: Project,
  flags: {
    decisions?: Record<string, string | null | undefined>;
    edits?: Record<string, unknown>;
  } = {},
  rangeEvidence?: RangeEvidenceMap,
): HighlightIdentityGroup[] {
  const candidates = project.moments.map((moment) => {
    const candidate = candidateFromMoment(moment, project, rangeEvidence);
    return {
      ...candidate,
      hasDecision: Boolean(flags.decisions?.[moment.momentId]),
      hasEdit: Boolean(flags.edits?.[moment.momentId]),
    };
  });
  return consolidateHighlightCandidates(candidates);
}

export function momentsNeedingDeepEvidence(
  project: Project,
  rangeEvidence?: RangeEvidenceMap,
): string[] {
  const candidates = project.moments.map((moment) =>
    candidateFromMoment(moment, project, rangeEvidence),
  );
  const needed = new Set<string>();
  for (let i = 0; i < candidates.length; i += 1) {
    const left = candidates[i]!;
    if (visualSequence(left)?.length) {
      continue;
    }
    for (let j = 0; j < candidates.length; j += 1) {
      if (i === j) {
        continue;
      }
      const right = candidates[j]!;
      if (!sameMedia(left, right) || !similarDuration(left, right)) {
        continue;
      }
      if (temporalOverlap(left, right) > 0) {
        continue;
      }
      needed.add(left.id);
      break;
    }
  }
  return [...needed];
}

export function canonicalLibraryIdsFromProject(
  project: Project,
  rangeEvidence?: RangeEvidenceMap,
): Set<string> {
  const ids = new Set<string>();
  for (const group of consolidateProjectMoments(project, {}, rangeEvidence)) {
    const momentId = group.representative.id;
    if (!momentId.startsWith("enc_")) {
      continue;
    }
    const encounterId = momentId.slice(4).trim();
    if (encounterId) {
      ids.add(`encounter:${encounterId}`);
    }
  }
  return ids;
}

export function alignLibraryItemsToProjectHighlights(
  items: LibraryItem[],
  project: Project,
  rangeEvidence?: RangeEvidenceMap,
): LibraryItem[] {
  const canonicalIds = canonicalLibraryIdsFromProject(project, rangeEvidence);
  if (!canonicalIds.size) {
    return items;
  }
  const sources = new Set(
    project.media.map((media) => normalizeSource(media.originalPath)).filter(Boolean),
  );
  const memberToCanonical = new Map<string, string>();
  for (const group of consolidateProjectMoments(project, {}, rangeEvidence)) {
    const representative = group.representative.id.startsWith("enc_")
      ? `encounter:${group.representative.id.slice(4)}`
      : "";
    if (!representative) {
      continue;
    }
    for (const memberId of group.memberIds) {
      if (!memberId.startsWith("enc_")) {
        continue;
      }
      memberToCanonical.set(`encounter:${memberId.slice(4)}`, representative);
    }
  }
  const remapped = remapDuplicateLibraryExports(items, canonicalIds, memberToCanonical);
  const presentCanonical = new Set(
    remapped.filter((item) => item.encounter && canonicalIds.has(item.id)).map((item) => item.id),
  );
  const keptMembers = new Set<string>();
  return remapped.filter((item) => {
    if (!item.encounter) {
      if (item.kind !== "export" || !item.encounterId) {
        return true;
      }
      const parent = item.encounterId.startsWith("encounter:")
        ? item.encounterId
        : `encounter:${item.encounterId}`;
      const source = normalizeSource(item.sourcePath);
      if (sources.size && source && !sources.has(source) && item.projectId !== project.projectId) {
        return true;
      }
      return canonicalIds.has(parent) || memberToCanonical.has(parent);
    }
    const source = normalizeSource(item.sourcePath);
    const belongs =
      item.projectId === project.projectId || Boolean(source && sources.has(source));
    if (!belongs) {
      return true;
    }
    if (canonicalIds.has(item.id)) {
      return true;
    }
    const canonical = memberToCanonical.get(item.id);
    if (!canonical || presentCanonical.has(canonical) || keptMembers.has(canonical)) {
      return false;
    }
    keptMembers.add(canonical);
    return true;
  });
}

export function remapDuplicateLibraryExports(
  items: LibraryItem[],
  canonicalIds: Set<string>,
  duplicateToCanonical: Map<string, string>,
): LibraryItem[] {
  return items.map((item) => {
    if (item.kind !== "export" || !item.encounterId) {
      return item;
    }
    const parent = item.encounterId.startsWith("encounter:")
      ? item.encounterId
      : `encounter:${item.encounterId}`;
    const canonical = duplicateToCanonical.get(parent);
    if (!canonical || !canonicalIds.has(canonical)) {
      return item;
    }
    return {
      ...item,
      encounterId: canonical.replace(/^encounter:/, ""),
    };
  });
}
