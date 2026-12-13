import { describe, expect, it } from "vitest";
import {
  highlightClassification,
  HIGHLIGHT_CLASSIFICATION_FILTERS,
  isBoilerplateEditorialExplanation,
  shouldShowWhyWorthClipping,
} from "./highlightClassification";
import type { LibraryItem } from "../types";

type Encounter = NonNullable<LibraryItem["encounter"]>;

function encounter(partial: Partial<Encounter> & Pick<Encounter, "outcome" | "reason">): Encounter {
  return {
    id: "row",
    startSec: 86.5,
    endSec: 106.5,
    ...partial,
  };
}

describe("highlightClassification", () => {
  it("needs-review with stale top-highlight tier shows Needs Review, not Historical/Top", () => {
    const row = encounter({
      outcome: "needs-review",
      reason: "Ordinary locomotion visual change without a distinctive reveal. Kept for review.",
      editorial: { tier: "top-highlight", explanation: "Existing recommendation policy determines this outcome." },
      whyWorthClipping: "Unexpected visual change lines up with a spoken reaction, so the beat is clip-worthy.",
    });
    expect(highlightClassification(row)).toBe("Needs Review");
    expect(shouldShowWhyWorthClipping(row)).toBe(false);
    expect(isBoilerplateEditorialExplanation(row.editorial?.explanation)).toBe(true);
  });

  it("recommended policy v2 is Top Highlight; older recommended is Historical", () => {
    expect(
      highlightClassification(
        encounter({ outcome: "recommended", reason: "ok", editorialPolicyVersion: 2 }),
      ),
    ).toBe("Top Highlight");
    expect(
      highlightClassification(encounter({ outcome: "recommended", reason: "ok" })),
    ).toBe("Historical Highlight");
  });

  it("filter chrome omits Historical Highlight", () => {
    expect(HIGHLIGHT_CLASSIFICATION_FILTERS).not.toContain("Historical Highlight");
    expect(HIGHLIGHT_CLASSIFICATION_FILTERS).toContain("Needs Review");
  });
});
