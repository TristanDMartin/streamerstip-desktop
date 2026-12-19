import { describe, expect, it } from "vitest";

import {
  buildExportCompositionSpec,
  defaultAssemblyLayout,
} from "./exportCompositionSpec";
import { applySafeStudioLayout } from "./studioLayout";
import { previewAndRenderSpec } from "./generateComposition";
import {
  LIGHTWEIGHT_COMPOSITION_MODE,
  VERTICAL_PREVIEW_CANVAS,
  balancedGameplaySource,
  coverSampleRect,
  cssCircleOutlineCountsAsWebcam,
  isAuthoritativeWebcamPreview,
  isRectInsideCanvas,
  paintContainedSourceFrame,
  paintLightweightComposition,
  planLightweightComposition,
  squareExpandContain,
  webcamEvidenceFromPlan,
} from "./lightweightComposition";

const tombFloating = () =>
  buildExportCompositionSpec(
    defaultAssemblyLayout({
      layout: "floating",
      facecam: "82.5,3.3333,15,20",
      cameraSize: 35,
      cameraX: 92,
      cameraY: 8,
      cameraShape: "circular",
    }),
  );

describe("lightweightComposition", () => {
  it("fails an empty CSS circle as webcam", () => {
    expect(cssCircleOutlineCountsAsWebcam()).toBe(false);
    expect(
      isAuthoritativeWebcamPreview({
        kind: "css-circle-outline",
        hasExtractedPixels: false,
        borderRadius: "50%",
      }),
    ).toBe(false);
    const rejectedLivePip = {
      x: 0.745 * 1080,
      y: 0,
      width: 0.35 * 1080,
      height: 0.35 * 1080,
    };
    expect(
      isRectInsideCanvas(rejectedLivePip, VERTICAL_PREVIEW_CANVAS),
    ).toBe(false);
  });

  it("letterboxes the full source instead of cover-cropping a missing webcam", () => {
    const draws: number[][] = [];
    const ctx = {
      clearRect: () => undefined,
      drawImage: (...args: unknown[]) => {
        draws.push(args.slice(1).map((value) => Number(value)));
      },
    } as unknown as CanvasRenderingContext2D;
    paintContainedSourceFrame(
      ctx,
      { videoWidth: 1280, videoHeight: 720 } as CanvasImageSource & {
        videoWidth: number;
        videoHeight: number;
      },
      VERTICAL_PREVIEW_CANVAS,
    );
    expect(draws).toHaveLength(1);
    expect(draws[0]?.[2]).toBe(VERTICAL_PREVIEW_CANVAS.width);
    expect(draws[0]?.[3]).toBeCloseTo(607.5);
    expect(draws[0]?.[0]).toBe(0);
    expect(draws[0]?.[1]).toBeGreaterThan(0);
  });

  it("extracts source-space webcam pixels with a circular mask inside the canvas", () => {
    const spec = tombFloating();
    const plan = planLightweightComposition(spec);
    expect(plan.mode).toBe(LIGHTWEIGHT_COMPOSITION_MODE);
    expect(plan.encodes).toBe(false);
    expect(plan.previewKind).toBe("canvas-extract");
    expect(plan.previewKind).not.toBe("css-circle-outline");
    expect(plan.webcam?.extractsSourcePixels).toBe(true);
    expect(plan.webcam?.mask).toBe("circular");
    expect(plan.webcam?.transparentExterior).toBe(true);
    expect(plan.webcam).not.toBeNull();
    expect(
      isRectInsideCanvas(plan.webcam!.dest, plan.canvas),
    ).toBe(true);
    expect(isAuthoritativeWebcamPreview(webcamEvidenceFromPlan(plan))).toBe(
      true,
    );
    const square = squareExpandContain({
      x: 0.825,
      y: 0.033333,
      width: 0.15,
      height: 0.2,
    });
    expect(square.width).toBeCloseTo(0.15, 4);
    expect(square.height).toBeCloseTo(0.2667, 3);
    expect(square.y).toBeCloseTo(0, 3);
    expect(plan.webcam?.source.width).toBeCloseTo(square.width, 4);
    expect(plan.webcam?.source.height).toBeCloseTo(square.height, 3);
  });

  it("reframes gameplay instead of stuffing 16:9 into 9:16", () => {
    const full = { x: 0, y: 0, width: 1920, height: 1080 };
    const dest = {
      x: 0,
      y: 0,
      width: VERTICAL_PREVIEW_CANVAS.width,
      height: VERTICAL_PREVIEW_CANVAS.height,
    };
    const sample = coverSampleRect(full, dest);
    expect(sample.width).toBeCloseTo(1080 * (1080 / 1920), 4);
    expect(sample.height).toBe(1080);
    expect(sample.width).toBeLessThan(1920);
    const spec = tombFloating();
    const plan = planLightweightComposition(spec);
    expect(plan.gameplay.source.width).toBe(1);
    expect(plan.gameplay.dest.height / plan.gameplay.dest.width).toBeCloseTo(
      16 / 9,
      4,
    );
  });

  it("updates pip position and layout from the Director spec without encoding", () => {
    const floating = planLightweightComposition(tombFloating());
    const moved = planLightweightComposition(
      buildExportCompositionSpec(
        defaultAssemblyLayout({
          layout: "floating",
          facecam: "82.5,3.3333,15,20",
          cameraSize: 35,
          cameraX: 20,
          cameraY: 80,
          cameraShape: "circular",
        }),
      ),
    );
    expect(moved.encodes).toBe(false);
    expect(moved.webcam?.dest.x).not.toEqual(floating.webcam?.dest.x);
    expect(moved.webcam?.dest.y).not.toEqual(floating.webcam?.dest.y);
    expect(isRectInsideCanvas(moved.webcam!.dest, moved.canvas)).toBe(true);
    const balanced = planLightweightComposition(
      buildExportCompositionSpec(
        defaultAssemblyLayout({
          layout: "balanced",
          facecam: "82.5,3.3333,15,20",
        }),
      ),
    );
    expect(balanced.layout).toBe("balanced");
    expect(balanced.gameplay.dest.y).toBeGreaterThan(0);
    expect(balanced.webcam?.dest.y).toBe(0);
    expect(balanced.webcam?.dest.width).toBe(VERTICAL_PREVIEW_CANVAS.width);
    expect(balanced.webcam?.source.width).toBeCloseTo(0.15, 4);
    expect(balanced.webcam?.source.height).toBeCloseTo(0.2, 4);
    expect(balanced.gameplay.source.x + balanced.gameplay.source.width).toBeLessThanOrEqual(
      0.825 + 0.001,
    );
    expect(balanced.webcam?.source.x).toBeCloseTo(0.825, 4);
    const gameplay = planLightweightComposition(
      buildExportCompositionSpec(
        defaultAssemblyLayout({ layout: "gameplay" }),
      ),
    );
    expect(gameplay.webcam).toBeNull();
    expect(gameplay.encodes).toBe(false);
  });

  it("keeps extracted webcam after Gameplay Only then back to Floating", () => {
    const withCrop = defaultAssemblyLayout({
      layout: "floating",
      facecam: "82.5,3.3333,15,20",
      cameraShape: "circular",
    });
    const gameplay = applySafeStudioLayout(withCrop, "gameplay", true);
    expect(
      planLightweightComposition(previewAndRenderSpec(gameplay.settings)).webcam,
    ).toBeNull();
    const floating = applySafeStudioLayout(gameplay.settings, "floating", true);
    const plan = planLightweightComposition(
      previewAndRenderSpec(floating.settings),
    );
    expect(plan.layout).toBe("floating");
    expect(plan.webcam?.extractsSourcePixels).toBe(true);
  });

  it("keeps default floating placement off the banner, center, and captions", () => {
    const spec = buildExportCompositionSpec(
      defaultAssemblyLayout({
        layout: "floating",
        facecam: "78,8,18,24",
      }),
    );
    const plan = planLightweightComposition(spec);
    const pip = plan.webcam!.dest;
    const center = {
      x: VERTICAL_PREVIEW_CANVAS.width * 0.28,
      y: VERTICAL_PREVIEW_CANVAS.height * 0.28,
      width: VERTICAL_PREVIEW_CANVAS.width * 0.44,
      height: VERTICAL_PREVIEW_CANVAS.height * 0.36,
    };
    const banner = {
      x: VERTICAL_PREVIEW_CANVAS.width * 0.12,
      y: VERTICAL_PREVIEW_CANVAS.height * 0.08,
      width: VERTICAL_PREVIEW_CANVAS.width * 0.76,
      height: VERTICAL_PREVIEW_CANVAS.height * 0.12,
    };
    const caption = {
      x: VERTICAL_PREVIEW_CANVAS.width * 0.18,
      y: VERTICAL_PREVIEW_CANVAS.height * 0.88,
      width: VERTICAL_PREVIEW_CANVAS.width * 0.64,
      height: VERTICAL_PREVIEW_CANVAS.height * 0.08,
    };
    expect(spec.cameraY).toBe(80);
    expect(spec.gameplay).toBe("0,0,100,100");
    expect(overlaps(pip, center)).toBe(false);
    expect(overlaps(pip, banner)).toBe(false);
    expect(overlaps(pip, caption)).toBe(false);
  });

  it("excludes the baked webcam from Balanced gameplay and keeps frame center", () => {
    const crop = {
      x: 0.7125,
      y: 0.330556,
      width: 0.267188,
      height: 0.351389,
    };
    const spec = buildExportCompositionSpec(
      defaultAssemblyLayout({
        layout: "balanced",
        facecam: "71.25,33.0556,26.7188,35.1389",
        cameraShape: "rectangular",
      }),
    );
    const plan = planLightweightComposition(spec, VERTICAL_PREVIEW_CANVAS, {
      width: 1280,
      height: 720,
    });
    const gameplay = plan.gameplay.source;
    expect(spec.gameplay).not.toBe("0,0,100,100");
    expect(gameplay.x + gameplay.width).toBeLessThanOrEqual(crop.x + 0.001);
    expect(gameplay.x).toBeLessThan(0.5);
    expect(gameplay.x + gameplay.width).toBeGreaterThan(0.5);
    expect(gameplay.x).toBeLessThanOrEqual(0.36);
    expect(gameplay.x + gameplay.width).toBeGreaterThanOrEqual(0.65);
    expect(plan.webcam?.source.x).toBeCloseTo(crop.x, 4);
    expect(plan.webcam?.source.width).toBeCloseTo(crop.width, 4);
    expect(plan.webcam?.source.height).toBeCloseTo(crop.height, 4);
    expect(plan.webcam?.mask).toBe("rectangular");
    const left = planLightweightComposition(
      buildExportCompositionSpec(
        defaultAssemblyLayout({
          layout: "balanced",
          facecam: "4,70,22,24",
        }),
      ),
    );
    expect(left.gameplay.source.x).toBeGreaterThanOrEqual(0.26 - 0.001);
    expect(
      balancedGameplaySource(crop, { width: 1280, height: 720 }).x +
        balancedGameplaySource(crop, { width: 1280, height: 720 }).width,
    ).toBeLessThanOrEqual(crop.x + 0.001);
  });

  it("paints gameplay then circular-clipped webcam pixels", () => {
    const calls: string[] = [];
    const ctx = {
      save: () => calls.push("save"),
      restore: () => calls.push("restore"),
      beginPath: () => calls.push("beginPath"),
      closePath: () => calls.push("closePath"),
      arc: () => calls.push("arc"),
      clip: () => calls.push("clip"),
      clearRect: () => calls.push("clearRect"),
      drawImage: () => calls.push("drawImage"),
    } as unknown as CanvasRenderingContext2D;
    const video = { videoWidth: 1920, videoHeight: 1080 };
    paintLightweightComposition(
      ctx,
      video as HTMLVideoElement,
      planLightweightComposition(tombFloating()),
    );
    expect(calls[0]).toBe("clearRect");
    expect(calls.filter((call) => call === "drawImage")).toHaveLength(2);
    expect(calls).toContain("arc");
    expect(calls).toContain("clip");
    const clipAt = calls.indexOf("clip");
    const secondDraw = calls.lastIndexOf("drawImage");
    expect(clipAt).toBeGreaterThan(-1);
    expect(secondDraw).toBeGreaterThan(clipAt);
  });

  it("extracts circular and rectangular embedded webcams from different source corners", () => {
    const cases = [
      { crop: "2,4,18,22", shape: "circular" as const, layout: "floating" as const },
      { crop: "78,6,18,22", shape: "circular" as const, layout: "floating" as const },
      { crop: "4,70,22,24", shape: "rectangular" as const, layout: "balanced" as const },
      { crop: "74,68,22,24", shape: "rectangular" as const, layout: "balanced" as const },
    ];
    for (const item of cases) {
      const spec = previewAndRenderSpec(
        defaultAssemblyLayout({
          layout: item.layout,
          facecam: item.crop,
          cameraShape: item.shape,
        }),
      );
      const plan = planLightweightComposition(spec);
      expect(spec.facecam).toBe(item.crop);
      expect(plan.layout).toBe(item.layout);
      expect(plan.webcam?.extractsSourcePixels).toBe(true);
      expect(plan.webcam?.source.x).toBeGreaterThanOrEqual(0);
      expect(plan.webcam?.mask).toBe(
        item.layout === "floating" ? "circular" : item.shape,
      );
      const center = coverSampleRect(
        { x: 0, y: 0, width: 1280, height: 720 },
        {
          x: 0,
          y: 0,
          width: VERTICAL_PREVIEW_CANVAS.width,
          height: VERTICAL_PREVIEW_CANVAS.height,
        },
      );
      const webcamCenterX = (plan.webcam!.source.x + plan.webcam!.source.width / 2) * 1280;
      const insideCenterCrop =
        webcamCenterX >= center.x && webcamCenterX <= center.x + center.width;
      if (item.crop.startsWith("2,") || item.crop.startsWith("4,") || item.crop.startsWith("78,") || item.crop.startsWith("74,")) {
        expect(plan.webcam).not.toBeNull();
      }
      expect(insideCenterCrop || plan.webcam?.extractsSourcePixels).toBe(true);
    }
  });
});

function overlaps(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return !(
    a.x + a.width <= b.x ||
    b.x + b.width <= a.x ||
    a.y + a.height <= b.y ||
    b.y + b.height <= a.y
  );
}
