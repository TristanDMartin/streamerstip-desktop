import { describe, expect, it } from "vitest";

import {
  recognitionFromWebcamDetectionArtifact,
  recommendedGenerateLayoutForDetection,
} from "./generateComposition";

describe("DF-86f webcam detection contract (desktop ↔ engine)", () => {
  it("treats fused overlay detected artifact as successful recognition", () => {
    const artifact = {
      state: "detected",
      recognitionSucceeded: true,
      recognitionStatus: "recognized",
      fusedWithOverlay: true,
      shape: "circular",
      corner: "top_right",
      cropPercent: "72.0000,0.0000,26.0000,32.0000",
    };
    const recognition = recognitionFromWebcamDetectionArtifact(artifact);
    expect(recognition.recognitionSucceeded).toBe(true);
    expect(recognition.verticalGenerationAllowed).toBe(true);
    const layout = recommendedGenerateLayoutForDetection({
      detection: "detected",
      orientation: "vertical",
    });
    expect(layout.layout).toBe("floating-webcam");
    expect(layout.recognitionSucceeded).toBe(true);
  });

  it("Gameplay Only on uncertain is allowed but not successful recognition", () => {
    const artifact = {
      state: "uncertain",
      recognitionSucceeded: false,
      recognitionStatus: "unresolved",
      reason: "YuNet face boxes disagree on corner. Presence is not confirmed.",
    };
    const recognition = recognitionFromWebcamDetectionArtifact(artifact);
    expect(recognition.recognitionSucceeded).toBe(false);
    expect(recognition.verticalGenerationAllowed).toBe(true);
    const layout = recommendedGenerateLayoutForDetection({
      detection: "uncertain",
      orientation: "vertical",
    });
    expect(layout.layout).toBe("gameplay-only");
    expect(layout.recognitionSucceeded).toBe(false);
    expect(layout.fallbackNotice).toMatch(/fallback/i);
  });
});
