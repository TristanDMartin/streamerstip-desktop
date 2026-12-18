import { describe, expect, it } from "vitest";

import {
  applyFloatingWebcamGesture,
  cameraControlsFromPip,
  floatingPipRect,
  hitTestFloatingWebcam,
} from "./floatingWebcamInteraction";

describe("floatingWebcamInteraction", () => {
  it("round-trips floating camera controls through the pip rect", () => {
    const input = { cameraSize: 35, cameraX: 50, cameraY: 16 };
    const rect = floatingPipRect(input);
    const actual = cameraControlsFromPip(rect);
    expect(actual.cameraSize).toBe(35);
    expect(Math.abs(actual.cameraX - 50)).toBeLessThanOrEqual(1);
    expect(Math.abs(actual.cameraY - 16)).toBeLessThanOrEqual(1);
  });

  it("hit-tests move inside the disk and resize near the rim", () => {
    const rect = floatingPipRect({ cameraSize: 35, cameraX: 50, cameraY: 16 });
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    expect(hitTestFloatingWebcam({ x: cx, y: cy }, rect)).toBe("move");
    expect(
      hitTestFloatingWebcam({ x: cx + rect.width / 2 - 2, y: cy }, rect),
    ).toBe("resize");
    expect(
      hitTestFloatingWebcam({ x: cx + rect.width, y: cy + rect.height }, rect),
    ).toBeNull();
  });

  it("moves and resizes without leaving the shared control ranges", () => {
    const start = { cameraSize: 35, cameraX: 50, cameraY: 16 };
    const startRect = floatingPipRect(start);
    const moved = applyFloatingWebcamGesture({
      kind: "move",
      start,
      startPoint: {
        x: startRect.x + startRect.width / 2,
        y: startRect.y + startRect.height / 2,
      },
      point: {
        x: startRect.x + startRect.width / 2 - 120,
        y: startRect.y + startRect.height / 2 + 80,
      },
    });
    expect(moved.cameraX).toBeLessThan(50);
    expect(moved.cameraY).toBeGreaterThan(16);
    expect(moved.cameraSize).toBe(35);
    const resized = applyFloatingWebcamGesture({
      kind: "resize",
      start,
      startPoint: {
        x: startRect.x + startRect.width,
        y: startRect.y + startRect.height / 2,
      },
      point: {
        x: startRect.x + startRect.width + 80,
        y: startRect.y + startRect.height / 2,
      },
    });
    expect(resized.cameraSize).toBeGreaterThan(35);
    expect(resized.cameraSize).toBeLessThanOrEqual(55);
  });
});
