import type { LibraryItem } from "../types";
import { formatDuration } from "./format";

export type HighlightClassificationLabel =
  | "Top Highlight"
  | "Historical Highlight"
  | "Potential Highlight"
  | "Needs Review"
  | "Rejected";

type Encounter = NonNullable<LibraryItem["encounter"]>;

/**
 * Outcome wins over stale editorial.tier (DF-86c: needs-review + tier top-highlight
 * must never show Top/Historical Highlight chrome).
 */
export function highlightClassification(encounter: Encounter): HighlightClassificationLabel {
  if (encounter.outcome === "false-positive") {
    return "Rejected";
  }
  if (encounter.outcome === "recommended") {
    return encounter.editorialPolicyVersion === 2 ? "Top Highlight" : "Historical Highlight";
  }
  if (encounter.editorial?.tier === "potential-highlight") {
    return "Potential Highlight";
  }
  return "Needs Review";
}

/** Filter options for AI Highlights — no legacy Historical bucket in the chrome. */
export const HIGHLIGHT_CLASSIFICATION_FILTERS: HighlightClassificationLabel[] = [
  "Top Highlight",
  "Potential Highlight",
  "Needs Review",
  "Rejected",
];

export function isBoilerplateEditorialExplanation(text: string | null | undefined): boolean {
  if (!text?.trim()) return false;
  return /existing recommendation policy determines this outcome/i.test(text);
}

const ELIGIBILITY_TITLE =
  /eligible without speech|significant visual change|speech alone does not|available observations do not|observation did not|built-in hud|corroborated typed evidence|typed evidence for another category|^encounter at\s+\d/i;

const INTERNAL_CLASSIFICATION_TITLE =
  /^(unexpected visual beat|visual beat under review|speech moment under review)$/i;

const SPEECH_SHIFT_TITLE = /^visual shift with nearby reaction\b/i;
const CREATOR_TITLE_MAX = 72;

export function isCreatorClipTitle(text: string | null | undefined): boolean {
  const value = text?.trim() ?? "";
  if (!value) {
    return false;
  }
  return (
    !ELIGIBILITY_TITLE.test(value) &&
    !INTERNAL_CLASSIFICATION_TITLE.test(value) &&
    !isBoilerplateEditorialExplanation(value)
  );
}

function isDisplayClipTitle(text: string | null | undefined): boolean {
  const value = text?.trim() ?? "";
  if (!isCreatorClipTitle(value) || value.length > CREATOR_TITLE_MAX) {
    return false;
  }
  return !SPEECH_SHIFT_TITLE.test(value);
}

export function creatorTitleFromTranscript(
  text: string | null | undefined,
): string | null {
  const trimmed = text?.trim().replace(/\s+/g, " ") ?? "";
  if (!isDisplayClipTitle(trimmed)) {
    return null;
  }
  const words = trimmed.split(" ");
  if (words.length < 2 && trimmed.length < 12) {
    return null;
  }
  const sentence = trimmed.split(/(?<=[.!?])\s/)[0] ?? trimmed;
  return isDisplayClipTitle(sentence) ? sentence : null;
}

export function creatorClipTitle(input: {
  quote?: string | null;
  explanation?: string | null;
  title?: string | null;
  description?: string | null;
  transcript?: string | null;
  startMs: number;
}): string {
  const candidates = [
    input.quote,
    input.title,
    input.description,
    creatorTitleFromTranscript(input.transcript),
    input.explanation,
  ];
  for (const candidate of candidates) {
    if (isDisplayClipTitle(candidate)) {
      return candidate!.trim();
    }
  }
  return `Clip at ${formatDuration(input.startMs)}`;
}

/** Hide clip-worthy marketing chrome when outcome is not recommended. */
export function shouldShowWhyWorthClipping(encounter: Encounter): boolean {
  if (encounter.outcome !== "recommended") return false;
  const text = encounter.whyWorthClipping?.trim();
  if (!text) return false;
  return text !== encounter.reason.trim();
}
