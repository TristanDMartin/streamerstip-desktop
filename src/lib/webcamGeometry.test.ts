import { describe, expect, it } from "vitest";

import {
  GENERIC_TOP_RIGHT_CROP,
  classifyWebcamCorner,
  gameplayComplement,
  inferWebcamShape,
  isGenericTopRightFallback,
  parsePercentRect,
  resolveWebcamGeometry,
  reliableWebcamCrop,
  validStoredCrop,
} from "./webcamGeometry";

describe("webcamGeometry", () => {
  it("treats high or medium stored geometry as reliable webcam crop", () => {
    expect(
      reliableWebcamCrop({
        crop: "78,8,18,24",
        geometry: {
          crop: "78,8,18,24",
          confidence: "high",
          source: "detected",
        },
      }),
    ).toBe("78,8,18,24");
    expect(
      reliableWebcamCrop({
        crop: "78,8,18,24",
        geometry: {
          crop: "78,8,18,24",
          confidence: "low",
          source: "detected",
        },
      }),
    ).toBeNull();
  });

  it("rejects the generic top-right fallback box", () => {
    expect(isGenericTopRightFallback(GENERIC_TOP_RIGHT_CROP)).toBe(true);
    expect(isGenericTopRightFallback("70, 5, 28, 32")).toBe(true);
    expect(validStoredCrop(GENERIC_TOP_RIGHT_CROP)).toBeNull();
    expect(isGenericTopRightFallback("75,0,25,25")).toBe(false);
  });

  it("classifies corners, disk-like squares, and none", () => {
    const topRight = parsePercentRect("75,0,25,25")!;
    const topLeft = parsePercentRect("0,0,22,24")!;
    const bottomRight = parsePercentRect("70,70,28,28")!;
    const wide = parsePercentRect("0,0,80,40")!;
    expect(classifyWebcamCorner(topRight)).toBe("top-right");
    expect(classifyWebcamCorner(topLeft)).toBe("top-left");
    expect(classifyWebcamCorner(bottomRight)).toBe("bottom-right");
    expect(inferWebcamShape(topRight)).toBe("circular");
    expect(inferWebcamShape(wide)).toBe("rectangular");
    expect(inferWebcamShape(topRight, "none")).toBe("none");
  });

  it("prefers stored or detected crop and never invents top-right", () => {
    expect(resolveWebcamGeometry({ stored: null, detectedCrop: null, manualCrop: "" })).toBeNull();
    expect(
      resolveWebcamGeometry({
        stored: {
          crop: GENERIC_TOP_RIGHT_CROP,
          shape: "rectangular",
          corner: "top-right",
          confidence: "high",
          source: "stored",
        },
      }),
    ).toBeNull();
    const detected = resolveWebcamGeometry({
      detectedCrop: "75,0,25,25",
    });
    expect(detected?.source).toBe("detected");
    expect(detected?.corner).toBe("top-right");
    expect(detected?.confidence).toBe("medium");
    const stored = resolveWebcamGeometry({
      stored: {
        crop: "2,3,20,22",
        shape: "rectangular",
        corner: "top-left",
        confidence: "high",
        source: "stored",
      },
      detectedCrop: "75,0,25,25",
    });
    expect(stored?.crop).toContain("2");
    expect(stored?.source).toBe("stored");
  });

  it("builds a gameplay complement from the webcam band", () => {
    const right = parsePercentRect("80,0,20,34")!;
    expect(gameplayComplement(right).startsWith("0,0,")).toBe(true);
  });
});
