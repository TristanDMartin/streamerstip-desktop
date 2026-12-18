import { describe, expect, it } from "vitest";

import {
  buildExportCompositionSpec,
  defaultAssemblyLayout,
} from "./exportCompositionSpec";
import { compositionPreviewGeometry } from "./compositionPreview";
import {
  isAuthoritativeWebcamPreview,
  planLightweightComposition,
  webcamEvidenceFromPlan,
} from "./lightweightComposition";
import {
  DIRECTOR_ASSEMBLY_WORKER,
  GENERATE_LAYOUTS,
  LEGACY_SCANNER_DIRECTOR_WORKER,
  assemblyJsonHasCircularMask,
  buildAssemblyRequestEnvelope,
  canonicalScannerLayout,
  isFinishedPortraitClip,
  prepareGenerate,
  previewAndRenderSpec,
  recommendedGenerateLayout,
  recommendedGenerateLayoutForDetection,
  resolvePortraitLayout,
  resolveScannerExportLayout,
  scannerExportWorker,
} from "./generateComposition";
import { DIRECTOR_PRESETS } from "./studioLayout";
import type { EngineIdentity } from "./enginePin";
import { GENERIC_TOP_RIGHT_CROP, WEBCAM_MISSING_PROMPT } from "./webcamGeometry";

describe("generateComposition", () => {
  it("exposes Floating, Balanced Split, Gameplay Only, and Horizontal Full", () => {
    expect(GENERATE_LAYOUTS.map((item) => item.label)).toEqual([
      "Floating Webcam",
      "Balanced Split",
      "Gameplay Only",
      "Horizontal Full",
    ]);
    expect(DIRECTOR_PRESETS.map((preset) => preset.label)).toEqual(
      GENERATE_LAYOUTS.map((item) => item.label),
    );
  });

  it("uses the same spec for preview and render", () => {
    const settings = defaultAssemblyLayout({
      layout: "floating",
      facecam: "75,0,25,25",
      cameraShape: "circular",
    });
    const preview = previewAndRenderSpec(settings);
    const generated = prepareGenerate({ orientation: "vertical", settings });
    expect(generated.ok).toBe(true);
    if (!generated.ok) {
      return;
    }
    expect(generated.spec).toEqual(preview);
    expect(generated.worker).toBe(DIRECTOR_ASSEMBLY_WORKER);
    expect(generated.spec.layout).toBe("floating");
    expect(generated.spec.horizontal.layout).toBe("full");
    expect(generated.spec.contractVersion).toBe("directorCompositionContract.v1");
  });

  it("forces Horizontal Full on horizontal Generate", () => {
    const settings = defaultAssemblyLayout({
      layout: "floating",
      facecam: "75,0,25,25",
    });
    const generated = prepareGenerate({ orientation: "horizontal", settings });
    expect(generated.ok).toBe(true);
    if (!generated.ok) {
      return;
    }
    expect(generated.settings.layout).toBe("full");
    expect(generated.spec.layout).toBe("full");
  });

  it("refuses missing or generic webcam geometry instead of guessing top-right", () => {
    const missing = prepareGenerate({
      orientation: "vertical",
      settings: defaultAssemblyLayout({ layout: "floating" }),
    });
    expect(missing).toMatchObject({
      ok: false,
      code: "webcam-missing",
      prompt: WEBCAM_MISSING_PROMPT,
      worker: DIRECTOR_ASSEMBLY_WORKER,
    });
    const generic = prepareGenerate({
      orientation: "vertical",
      settings: defaultAssemblyLayout({
        layout: "balanced",
        facecam: GENERIC_TOP_RIGHT_CROP,
      }),
    });
    expect(generic.ok).toBe(false);
    if (generic.ok) {
      return;
    }
    expect(generic.code).toBe("webcam-generic-forbidden");
  });

  it("uses stored recording geometry for Floating Webcam", () => {
    const generated = prepareGenerate({
      orientation: "vertical",
      settings: defaultAssemblyLayout({ layout: "floating" }),
      storedGeometry: {
        crop: "75,0,25,25",
        shape: "circular",
        corner: "top-right",
        confidence: "high",
        source: "stored",
      },
    });
    expect(generated.ok).toBe(true);
    if (!generated.ok) {
      return;
    }
    expect(generated.spec.facecam).not.toBe(GENERIC_TOP_RIGHT_CROP);
    expect(generated.spec.webcam?.hasFacecam).toBe(true);
    expect(generated.spec.cameraShape).toBe("circular");
    expect(generated.spec.maskShape).toBe("circular");
    expect(generated.spec.webcam?.maskShape).toBe("circular");
  });

  it("routes scanner export through desktopAssembly, never the legacy director worker", () => {
    expect(scannerExportWorker()).toBe(DIRECTOR_ASSEMBLY_WORKER);
    expect(scannerExportWorker()).not.toBe(LEGACY_SCANNER_DIRECTOR_WORKER);
    expect(canonicalScannerLayout("floating")).toBe("floating");
    expect(canonicalScannerLayout("gameplay-only")).toBe("gameplay");
    expect(canonicalScannerLayout("reaction")).toBeNull();
  });

  it("traces circular maskShape onto Generate assembly JSON", () => {
    const settings = defaultAssemblyLayout({
      layout: "floating",
      facecam: "82.5000,3.3333,15.0000,20.0000",
      cameraShape: "circular",
      cameraSize: 35,
    });
    const generated = prepareGenerate({ orientation: "vertical", settings });
    expect(generated.ok).toBe(true);
    if (!generated.ok) {
      return;
    }
    expect(generated.spec).toEqual(previewAndRenderSpec(generated.settings));
    expect(generated.spec.maskShape).toBe("circular");
    expect(generated.spec.webcam?.maskShape).toBe("circular");
    const envelope = buildAssemblyRequestEnvelope(generated.spec);
    const raw = JSON.stringify(envelope);
    expect(assemblyJsonHasCircularMask(raw)).toBe(true);
    const parsed = JSON.parse(raw) as {
      compositionSpec: { maskShape: string; webcam: { maskShape: string } };
    };
    expect(parsed.compositionSpec.maskShape).toBe("circular");
    expect(parsed.compositionSpec.webcam.maskShape).toBe("circular");
    const preview = compositionPreviewGeometry(generated.spec);
    expect(preview.layout).toBe("floating");
    expect(preview.gameplayFit).toBe("cover");
    expect(
      isAuthoritativeWebcamPreview({
        kind: "css-circle-outline",
        hasExtractedPixels: false,
        borderRadius: preview.webcamPip?.borderRadius,
      }),
    ).toBe(false);
    const plan = planLightweightComposition(generated.spec);
    expect(isAuthoritativeWebcamPreview(webcamEvidenceFromPlan(plan))).toBe(
      true,
    );
    const dropped = JSON.parse(raw) as {
      compositionSpec: { maskShape?: string; webcam: { maskShape?: string } };
    };
    delete dropped.compositionSpec.maskShape;
    delete dropped.compositionSpec.webcam.maskShape;
    expect(assemblyJsonHasCircularMask(JSON.stringify(dropped))).toBe(false);
  });

  it("refuses Generate when loaded engine SHA does not match expected", () => {
    const engine: EngineIdentity = {
      expectedSha: "3328e2e1b1ab4a0e66fa6a8d8736dbefa105ac76",
      actualSha: "89d3db5ccbc986d9c5d8fce96c3979652ccb7b5d",
      loadedRoot: "E:/debug/tippy-runtime/engine",
      canonicalRoot: "E:/tippy-vod-guard",
      source: "packaged",
      matches: false,
      refuseMessage: "Generate refused: loaded engine SHA does not match expected.",
    };
    const generated = prepareGenerate({
      orientation: "vertical",
      settings: defaultAssemblyLayout({
        layout: "floating",
        facecam: "75,0,25,25",
      }),
      engine,
    });
    expect(generated.ok).toBe(false);
    if (generated.ok) {
      return;
    }
    expect(generated.code).toBe("engine-sha-mismatch");
    expect(generated.prompt).toContain("does not match expected");
  });

  it("allows Gameplay Only without webcam geometry", () => {
    const generated = prepareGenerate({
      orientation: "vertical",
      settings: defaultAssemblyLayout({ layout: "gameplay" }),
    });
    expect(generated.ok).toBe(true);
    if (!generated.ok) {
      return;
    }
    expect(generated.spec.layout).toBe("gameplay");
    expect(generated.spec.webcam?.hasFacecam).toBe(false);
  });

  it("resolves vertical export to an accepted portrait layout", () => {
    expect(resolvePortraitLayout({ requested: "full" })).toBe("gameplay");
    expect(
      resolvePortraitLayout({
        requested: "full",
        facecam: "75,0,25,25",
        geometry: {
          crop: "75,0,25,25",
          confidence: "high",
          source: "detected",
        },
      }),
    ).toBe("floating");
    expect(
      resolvePortraitLayout({
        requested: "balanced",
        facecam: "75,0,25,25",
        geometry: {
          crop: "75,0,25,25",
          confidence: "medium",
          source: "stored",
        },
      }),
    ).toBe("balanced");
    expect(
      resolvePortraitLayout({
        requested: "floating",
        facecam: "75,0,25,25",
        geometry: {
          crop: "75,0,25,25",
          confidence: "low",
          source: "detected",
        },
      }),
    ).toBe("gameplay");
    const generated = prepareGenerate({
      orientation: "vertical",
      settings: defaultAssemblyLayout({ layout: "full" }),
    });
    expect(generated.ok).toBe(true);
    if (!generated.ok) {
      return;
    }
    expect(generated.settings.layout).toBe("gameplay");
    expect(generated.spec.layout).toBe("gameplay");
  });

  it("recommends Gameplay Only when the recording has no reliable webcam", () => {
    expect(recommendedGenerateLayout({
      hasReliableWebcam: false,
      orientation: "vertical",
    })).toBe("gameplay-only");
    expect(recommendedGenerateLayout({
      hasReliableWebcam: true,
      orientation: "vertical",
    })).toBe("floating-webcam");
    expect(recommendedGenerateLayout({
      hasReliableWebcam: false,
      orientation: "horizontal",
    })).toBe("horizontal-full");
    const generated = prepareGenerate({
      orientation: "vertical",
      settings: defaultAssemblyLayout({
        layout: canonicalScannerLayout(
          recommendedGenerateLayout({
            hasReliableWebcam: false,
            orientation: "vertical",
          }),
        ) ?? "gameplay",
      }),
    });
    expect(generated.ok).toBe(true);
    if (!generated.ok) {
      return;
    }
    expect(generated.spec.layout).toBe("gameplay");
  });

  it("fails if vertical export letterboxes a 16:9 frame and calls it a portrait clip", () => {
    const letterbox = buildExportCompositionSpec(
      defaultAssemblyLayout({ layout: "full" }),
    );
    expect(letterbox.layout).toBe("full");
    expect(letterbox.vertical.layout).toBe("full");
    expect(letterbox.safeFallback).toBe(true);
    expect(isFinishedPortraitClip({
      width: 1080,
      height: 1920,
      orientation: "vertical",
      layout: letterbox.layout,
      letterboxed: true,
    })).toBe(false);
    expect(resolveScannerExportLayout({
      orientation: "vertical",
      layout: "full",
    })).toBe("gameplay");
    expect(resolveScannerExportLayout({
      orientation: "vertical",
      layout: "full",
      webcamGeometry: {
        crop: "82.5,3.3333,15,20",
        shape: "circular",
        corner: "top-right",
        confidence: "medium",
        source: "detected",
      },
    })).toBe("floating");
    expect(resolveScannerExportLayout({
      orientation: "vertical",
      layout: "balanced",
    })).toBe("gameplay");
    expect(resolvePortraitLayout({
      requested: "balanced",
      facecam: "75,0,25,25",
      geometry: {
        crop: "75,0,25,25",
        confidence: "medium",
        source: "stored",
      },
    })).toBe("balanced");
    const generated = prepareGenerate({
      orientation: "vertical",
      settings: defaultAssemblyLayout({ layout: "full" }),
    });
    expect(generated.ok).toBe(true);
    if (!generated.ok) {
      return;
    }
    expect(generated.spec.layout).not.toBe("full");
    expect(generated.spec.vertical.layout).not.toBe("full");
    expect(generated.spec.layout).toBe("gameplay");
    expect(isFinishedPortraitClip({
      width: 1080,
      height: 1920,
      orientation: "vertical",
      layout: generated.spec.layout,
    })).toBe(true);
    const floating = prepareGenerate({
      orientation: "vertical",
      settings: defaultAssemblyLayout({ layout: "full" }),
      storedGeometry: {
        crop: "82.5,3.3333,15,20",
        shape: "circular",
        corner: "top-right",
        confidence: "medium",
        source: "detected",
      },
    });
    expect(floating.ok).toBe(true);
    if (!floating.ok) {
      return;
    }
    expect(floating.spec.layout).toBe("floating");
    expect(floating.spec.maskShape).toBe("circular");
  });

  it("uses Gameplay Only on positive no-webcam and documents unavailable fallback", () => {
    expect(recommendedGenerateLayoutForDetection({
      detection: "none",
      orientation: "vertical",
    })).toEqual({ layout: "gameplay-only", fallbackNotice: null });
    expect(recommendedGenerateLayoutForDetection({
      detection: "detected",
      orientation: "vertical",
    }).layout).toBe("floating-webcam");
    const unavailable = recommendedGenerateLayoutForDetection({
      detection: "unavailable",
      orientation: "vertical",
    });
    expect(unavailable.layout).toBe("gameplay-only");
    expect(unavailable.fallbackNotice).toMatch(/not ruled out/);
  });
});
