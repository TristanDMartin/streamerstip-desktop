import { describe, expect, it } from "vitest";

import {
  buildExportCompositionSpec,
  COMPOSITION_CONTRACT_VERSION,
  defaultAssemblyLayout,
  resetAssemblyToAutomatic,
} from "./exportCompositionSpec";
import { applySafeStudioLayout, DIRECTOR_PRESETS } from "./studioLayout";

describe("exportCompositionSpec", () => {
  it("builds engine spec with manual balanced split crops", () => {
    const layout = defaultAssemblyLayout({
      layout: "balanced",
      placementMode: "manual",
      webcamPlacement: "bottom",
      cameraShape: "circular",
      facecam: "70,5,28,32",
      gameplay: "0,0,100,65",
      cameraSize: 40,
    });
    const spec = buildExportCompositionSpec(layout);
    expect(spec.desktopLayout).toBe("balanced");
    expect(spec.webcamPlacement).toBe("bottom");
    expect(spec.cameraShape).toBe("circular");
    expect(spec.facecam).toBe("70,5,28,32");
    expect(spec.gameplay).toBe("0,0,100,65");
    expect(spec.safeFallback).toBe(false);
    expect(spec.webcam?.hasFacecam).toBe(true);
    expect(spec.region).toBe("70,5,28,32");
    expect(spec.vertical?.webcamPanelShare).toBe(0.35);
    expect(spec.vertical?.gameplayPanelShare).toBe(0.65);
    expect(spec.webcam?.cropRatio?.unit).toBe("ratio");
    expect(spec.webcam?.regionArg).toBe("70,5,28,32");
    expect(spec.maskShape).toBe("circular");
    expect(spec.contractVersion).toBe("directorCompositionContract.v1");
  });

  it("uses automatic crops when placement mode is automatic", () => {
    const layout = defaultAssemblyLayout({
      layout: "balanced",
      placementMode: "automatic",
    });
    const spec = buildExportCompositionSpec(layout);
    expect(spec.placementMode).toBe("automatic");
    expect(spec.webcamPlacement).toBe("automatic");
    expect(spec.facecam).toBe("70,5,28,32");
    expect(spec.gameplay).toBe("0,0,100,65");
  });

  it("maps every Layouts preset to directorCompositionContract.v1 (offline)", () => {
    const base = defaultAssemblyLayout({
      facecam: "80,0,19,34",
      placementMode: "manual",
    });
    for (const preset of DIRECTOR_PRESETS) {
      const applied = applySafeStudioLayout(base, preset.layout, true);
      const spec = buildExportCompositionSpec(applied.settings);
      expect(spec.contractVersion).toBe(COMPOSITION_CONTRACT_VERSION);
      expect(spec.horizontal.layout).toBe("full");
      expect(spec.maskShape).toBe(applied.settings.cameraShape);
      if (preset.layout === "balanced") {
        expect(spec.vertical?.webcamPanelShare).toBe(0.35);
        expect(spec.vertical?.gameplayPanelShare).toBe(0.65);
      }
      if (preset.layout === "gaming") {
        expect(spec.desktopLayout).toBe("reaction");
        expect(spec.vertical?.webcamPanelShare).toBe(0.45);
      }
      if (preset.layout === "gameplay") {
        expect(spec.vertical?.webcamPanelShare).toBe(0);
        expect(spec.vertical?.gameplayPanelShare).toBe(1);
      }
    }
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
});