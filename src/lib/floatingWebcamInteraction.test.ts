import { describe, expect, it } from "vitest";

import { defaultAssemblyLayout } from "./exportCompositionSpec";
import { prepareGenerate, previewAndRenderSpec } from "./generateComposition";
import {
  applyFloatingWebcamGesture,
  cameraControlsFromPip,
  floatingPipRect,
  hitTestFloatingWebcam,
  platformSafeZoneRect,
  resizePipFromCorner,
} from "./floatingWebcamInteraction";
import {
  VERTICAL_PREVIEW_CANVAS,
  planLightweightComposition,
} from "./lightweightComposition";

describe("floatingWebcamInteraction", () => {
  it("round-trips floating camera controls through the pip rect", () => {
    const input = { cameraSize: 35, cameraX: 50, cameraY: 16 };
    const rect = floatingPipRect(input);
    const actual = cameraControlsFromPip(rect);
    expect(actual.cameraSize).toBe(35);
    expect(Math.abs(actual.cameraX - 50)).toBeLessThanOrEqual(1);
    expect(Math.abs(actual.cameraY - 16)).toBeLessThanOrEqual(1);
  });

  it("click-selects then hit-tests move and corner resize", () => {
    const rect = floatingPipRect({ cameraSize: 35, cameraX: 50, cameraY: 16 });
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    expect(hitTestFloatingWebcam({ x: cx, y: cy }, rect, false)).toBe("select");
    expect(hitTestFloatingWebcam({ x: cx, y: cy }, rect, true)).toBe("move");
    expect(
      hitTestFloatingWebcam(
        { x: rect.x + rect.width, y: rect.y + rect.height },
        rect,
        true,
      ),
    ).toBe("se");
    expect(
      hitTestFloatingWebcam({ x: cx + rect.width, y: cy + rect.height }, rect, true),
    ).toBeNull();
  });

  it("corner resize locks square aspect from the opposite corner", () => {
    const start = floatingPipRect({ cameraSize: 35, cameraX: 50, cameraY: 16 });
    const resized = resizePipFromCorner({
      corner: "se",
      start,
      point: {
        x: start.x + start.width + 120,
        y: start.y + start.height + 40,
      },
      canvas: VERTICAL_PREVIEW_CANVAS,
    });
    expect(resized.width).toBe(resized.height);
    expect(resized.width).toBeGreaterThan(start.width);
    expect(Math.abs(resized.x - start.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(resized.y - start.y)).toBeLessThanOrEqual(1);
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
      snap: false,
    });
    expect(moved.controls.cameraX).toBeLessThan(50);
    expect(moved.controls.cameraY).toBeGreaterThan(16);
    expect(moved.controls.cameraSize).toBe(35);
    const resized = applyFloatingWebcamGesture({
      kind: "se",
      start,
      startPoint: {
        x: startRect.x + startRect.width,
        y: startRect.y + startRect.height,
      },
      point: {
        x: startRect.x + startRect.width + 80,
        y: startRect.y + startRect.height + 80,
      },
      snap: false,
    });
    expect(resized.controls.cameraSize).toBeGreaterThan(35);
    expect(resized.controls.cameraSize).toBeLessThanOrEqual(55);
  });

  it("snaps moves to canvas center with a guide", () => {
    const start = { cameraSize: 30, cameraX: 48, cameraY: 40 };
    const startRect = floatingPipRect(start);
    const result = applyFloatingWebcamGesture({
      kind: "move",
      start,
      startPoint: {
        x: startRect.x + startRect.width / 2,
        y: startRect.y + startRect.height / 2,
      },
      point: {
        x: VERTICAL_PREVIEW_CANVAS.width / 2,
        y: startRect.y + startRect.height / 2,
      },
      snap: true,
    });
    expect(result.controls.cameraX).toBe(50);
    expect(
      result.guides.some((guide) => guide.axis === "x" && guide.kind === "center"),
    ).toBe(true);
  });

  it("exposes a platform safe-zone inset for overlay drawing", () => {
    const safe = platformSafeZoneRect();
    expect(safe.x).toBeCloseTo(VERTICAL_PREVIEW_CANVAS.width * 0.06);
    expect(safe.y).toBeCloseTo(VERTICAL_PREVIEW_CANVAS.height * 0.12);
    expect(safe.width).toBeCloseTo(VERTICAL_PREVIEW_CANVAS.width * 0.88);
    expect(safe.height).toBeCloseTo(VERTICAL_PREVIEW_CANVAS.height * 0.7);
  });

  it("keeps interactive pip geometry identical to preview/export plan dest", () => {
    const settings = defaultAssemblyLayout({
      layout: "floating",
      facecam: "82.5,3.3333,15,20",
      cameraShape: "circular",
      cameraSize: 42,
      cameraX: 18,
      cameraY: 22,
      placementMode: "manual",
      webcamPlacement: "top",
    });
    const preview = previewAndRenderSpec(settings);
    const prepared = prepareGenerate({ orientation: "vertical", settings });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) {
      return;
    }
    expect(prepared.spec).toEqual(preview);
    const plan = planLightweightComposition(preview);
    const interactive = floatingPipRect({
      cameraSize: settings.cameraSize,
      cameraX: settings.cameraX,
      cameraY: settings.cameraY,
    });
    expect(preview.cameraSize).toBe(42);
    expect(preview.cameraX).toBe(18);
    expect(preview.cameraY).toBe(22);
    expect(plan.webcam?.dest).toEqual(interactive);
  });
});
