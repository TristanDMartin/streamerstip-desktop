import { describe, expect, it } from "vitest";

import {
  DIRECTOR_COMPOSITION_CONTRACT,
  buildExportCompositionSpec,
  defaultAssemblyLayout,
  resetAssemblyToAutomatic,
} from "./exportCompositionSpec";
import { applySafeStudioLayout, DIRECTOR_PRESETS } from "./studioLayout";
import { GENERIC_TOP_RIGHT_CROP } from "./webcamGeometry";

describe("exportCompositionSpec", () => {
  it("builds engine spec with manual balanced split crops", () => {
    const layout = defaultAssemblyLayout({
      layout: "balanced",
      placementMode: "manual",
      webcamPlacement: "bottom",
      cameraShape: "circular",
      facecam: "75,0,25,25",
      gameplay: "0,0,75,100",
      cameraSize: 40,
    });
    const spec = buildExportCompositionSpec(layout);
    expect(spec.contractVersion).toBe(DIRECTOR_COMPOSITION_CONTRACT);
    expect(spec.desktopLayout).toBe("balanced");
    expect(spec.webcamPlacement).toBe("bottom");
    expect(spec.cameraShape).toBe("circular");
    expect(spec.facecam).toBe("75,0,25,25");
    expect(spec.gameplay).toBe("0,0,75,100");
    expect(spec.safeFallback).toBe(false);
    expect(spec.webcam?.hasFacecam).toBe(true);
    expect(spec.region).toBe("75,0,25,25");
    expect(spec.gameplay).toBe("0,0,75,100");
    expect(spec.vertical.webcamPanelShare).toBeGreaterThan(0.2);
    expect(spec.vertical.gameplayPanelShare).toBeLessThan(0.8);
    expect(
      (spec.vertical.webcamPanelShare ?? 0) + (spec.vertical.gameplayPanelShare ?? 0),
    ).toBeCloseTo(1, 5);
    expect(spec.horizontal.layout).toBe("full");
  });

  it("keeps Balanced gameplay off the recovered webcam crop", () => {
    const spec = buildExportCompositionSpec(
      defaultAssemblyLayout({
        layout: "balanced",
        facecam: "71.25,33.0556,26.7188,35.1389",
      }),
    );
    const gameplay = spec.gameplay.split(",").map((part) => Number(part));
    expect(spec.layout).toBe("balanced");
    expect(spec.gameplay).not.toBe("0,0,100,100");
    expect((gameplay[0] ?? 0) + (gameplay[2] ?? 0)).toBeLessThanOrEqual(71.25 + 0.05);
    expect(spec.facecam).toBe("71.25,33.0556,26.7188,35.1389");
  });

  it("does not invent a generic top-right crop in automatic mode", () => {
    const layout = defaultAssemblyLayout({
      layout: "balanced",
      placementMode: "automatic",
    });
    const spec = buildExportCompositionSpec(layout);
    expect(spec.placementMode).toBe("automatic");
    expect(spec.webcamPlacement).toBe("automatic");
    expect(spec.facecam).toBe("");
    expect(spec.facecam).not.toBe(GENERIC_TOP_RIGHT_CROP);
    expect(spec.webcam?.hasFacecam).toBe(false);
    expect(spec.gameplay).not.toBe("0,0,100,70");
  });

  it("uses stored crop for automatic floating without the generic box", () => {
    const spec = buildExportCompositionSpec(
      defaultAssemblyLayout({
        layout: "floating",
        placementMode: "automatic",
        facecam: "75,2,22,30",
      }),
    );
    expect(spec.layout).toBe("floating");
    expect(spec.facecam).toBe("75,2,22,30");
    expect(spec.cameraShape).toBe("circular");
    expect(spec.maskShape).toBe("circular");
    expect(spec.webcam?.maskShape).toBe("circular");
    expect(spec.webcam?.regionArg).toBe("75,2,22,30");
  });

  it("reset clears manual overrides", () => {
    const layout = defaultAssemblyLayout({
      placementMode: "manual",
      facecam: "1,2,3,4",
      gameplay: "5,6,7,8",
      webcamPlacement: "top",
    });
    const reset = resetAssemblyToAutomatic(layout);
    expect(reset.placementMode).toBe("automatic");
    expect(reset.facecam).toBe("");
    expect(reset.gameplay).toBe("");
  });

  it("carries the contract on every Generate preset", () => {
    for (const preset of DIRECTOR_PRESETS) {
      const applied = applySafeStudioLayout(
        defaultAssemblyLayout({ facecam: "75,0,25,25" }),
        preset.layout,
        true,
      );
      const spec = buildExportCompositionSpec(applied.settings);
      expect(spec.contractVersion).toBe(DIRECTOR_COMPOSITION_CONTRACT);
      expect(spec.horizontal.layout).toBe("full");
    }
  });
});
