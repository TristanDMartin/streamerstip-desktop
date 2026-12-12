import { describe, expect, it } from "vitest";

import { buildExportCompositionSpec, defaultAssemblyLayout, resetAssemblyToAutomatic } from "./exportCompositionSpec";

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