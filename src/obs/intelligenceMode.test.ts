import { expect, test } from "vitest";
import {
  intelligenceModeLabel,
  intelligenceModeUsesClaudeMock,
  isIntelligenceMode,
} from "./intelligenceMode";

test("intelligence modes label Tippy Local and Tippy AI Enhanced", () => {
  expect(isIntelligenceMode("tippy-local")).toBe(true);
  expect(isIntelligenceMode("tippy-ai-enhanced")).toBe(true);
  expect(isIntelligenceMode("live")).toBe(false);
  expect(intelligenceModeLabel("tippy-local")).toBe("Tippy Local");
  expect(intelligenceModeLabel("tippy-ai-enhanced")).toBe("Tippy AI Enhanced");
  expect(intelligenceModeUsesClaudeMock("tippy-ai-enhanced")).toBe(true);
  expect(intelligenceModeUsesClaudeMock("tippy-local")).toBe(false);
});
