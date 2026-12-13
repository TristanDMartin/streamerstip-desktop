import type { LibraryItem } from "../types";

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

/** Hide clip-worthy marketing chrome when outcome is not recommended. */
export function shouldShowWhyWorthClipping(encounter: Encounter): boolean {
  if (encounter.outcome !== "recommended") return false;
  const text = encounter.whyWorthClipping?.trim();
  if (!text) return false;
  return text !== encounter.reason.trim();
}
