import { describe, expect, it } from "vitest";

import type { MediaAsset, Moment, Project } from "../types";
import { previewAndRenderSpec } from "./generateComposition";
import { galleryThumbnailCacheKey } from "./galleryThumbnails";
import {
  GALLERY_ACTIVE_PLAYER_CAP,
  GALLERY_PAGE_SIZE,
  GALLERY_PREVIEW_CACHE_CAP,
  applyGalleryDecision,
  applyGalleryWebcamLayout,
  boundGalleryPreviewCache,
  countActiveGalleryPlayers,
  createGalleryPreviewCache,
  defaultCardEdit,
  defaultGalleryComposition,
  galleryBatchExportIds,
  galleryAssemblyLayout,
  librarySharedComposition,
  persistLibraryGalleryCamera,
  galleryCaptionFrame,
  galleryCardsFromProject,
  galleryExportLayout,
  galleryTrimWindow,
  libraryDecisionForGallery,
  libraryItemIdForMoment,
  lookupGalleryPreviewCache,
  momentGalleryQueue,
  paginateGalleryCards,
  persistGalleryEdit,
  pruneGalleryDecisions,
  readGalleryState,
  sanitizeGalleryCardEdit,
  resolveGalleryPlayback,
  shouldAutoOpenResultsGallery,
  swipeDecisionFromDelta,
  undoGalleryDecision,
  visibleGalleryCards,
  writeGalleryState,
} from "./resultsGallery";

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => {
      data.delete(key);
    },
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

function media(partial: Partial<MediaAsset> = {}): MediaAsset {
  return {
    mediaId: "media_1",
    originalPath: "C:\\data\\clip.mp4",
    fileName: "clip.mp4",
    proxyPath: null,
    audioPath: null,
    thumbnailPath: null,
    previewPath: null,
    waveform: [],
    probe: {
      durationMs: 120_000,
      width: 1920,
      height: 1080,
      frameRate: 60,
      videoCodec: "h264",
      audioCodec: "aac",
      sizeBytes: 12_000_000,
    },
    importedAt: "2026-12-18T00:00:00.000Z",
    sourceBytes: 12_000_000,
    scenes: [],
    silences: [],
    webcamGeometry: {
      crop: "78,8,18,24",
      shape: "circular",
      corner: "top-right",
      confidence: "high",
      source: "detected",
    },
    ...partial,
  };
}

function moment(partial: Partial<Moment> & Pick<Moment, "momentId" | "category">): Moment {
  return {
    mediaId: "media_1",
    startMs: 1000,
    endMs: 8000,
    usableMs: 7000,
    quote: "Shield hold",
    explanation: "Payoff after the wait",
    previewPath: null,
    scores: {
      hookStrength: 0.8,
      emotion: 0.7,
      clarity: 0.8,
      payoff: 0.9,
      pacing: 0.6,
      standaloneContext: 0.8,
    },
    ...partial,
  };
}

function project(moments: Moment[], assets: MediaAsset[] = [media()]): Project {
  return {
    schemaVersion: 1,
    projectId: "proj_gallery",
    name: "Gallery fixture",
    ownerId: "owner",
    createdAt: "2026-12-18T00:00:00.000Z",
    updatedAt: "2026-12-18T00:00:00.000Z",
    media: assets,
    sequences: [],
    transcript: {
      mediaId: "media_1",
      segments: [
        {
          segmentId: "s1",
          startMs: 1000,
          endMs: 4000,
          text: "wait what",
          speaker: null,
          profanity: false,
          words: [
            { startMs: 1000, endMs: 1800, text: "wait" },
            { startMs: 1800, endMs: 2600, text: "what" },
          ],
        },
      ],
    },
    moments,
    jobs: [],
    actions: [],
    exports: [],
    brandProfile: {},
    tippyContext: { privacyMode: "local_first", versions: [] },
  };
}

describe("results gallery queues", () => {
  it("opens automatically only after analysis produced moments", () => {
    expect(shouldAutoOpenResultsGallery({ momentsCount: 3, analysisComplete: true })).toBe(true);
    expect(shouldAutoOpenResultsGallery({ momentsCount: 0, analysisComplete: true })).toBe(false);
    expect(shouldAutoOpenResultsGallery({ momentsCount: 3, analysisComplete: false })).toBe(false);
  });

  it("keeps Recommended as the primary queue and Needs Review separate", () => {
    expect(momentGalleryQueue({ category: "Recommended" })).toBe("recommended");
    expect(momentGalleryQueue({ category: "Needs Review" })).toBe("needs-review");
    const cards = galleryCardsFromProject(
      project([
        moment({ momentId: "enc_a", category: "Recommended", quote: "Clutch" }),
        moment({ momentId: "enc_b", category: "Needs Review", quote: "Maybe" }),
      ]),
      readGalleryState("proj_gallery", memoryStorage()),
    );
    expect(visibleGalleryCards(cards, "recommended").map((card) => card.momentId)).toEqual(["enc_a"]);
    expect(visibleGalleryCards(cards, "needs-review").map((card) => card.momentId)).toEqual(["enc_b"]);
  });

  it("uses creator titles instead of eligibility text", () => {
    const cards = galleryCardsFromProject(
      project([
        moment({
          momentId: "enc_visual",
          category: "Recommended",
          quote: "A significant visual change is eligible without speech.",
          explanation: "A significant visual change is eligible without speech.",
          startMs: 164000,
          endMs: 174000,
        }),
      ]),
      readGalleryState("proj_gallery", memoryStorage()),
    );
    expect(cards[0]?.title).toBe("Clip at 2:44");
  });

  it("uses an evidence title for Needs Review instead of a generic review label", () => {
    const cards = galleryCardsFromProject(
      project([
        moment({
          momentId: "enc_review",
          category: "Needs Review",
          quote: "Speech moment under review",
          explanation: "Rooftop traversal before the fight",
          startMs: 4500,
          endMs: 11500,
        }),
      ]),
      readGalleryState("proj_gallery", memoryStorage()),
    );
    expect(cards[0]?.title).toBe("Rooftop traversal before the fight");
  });

  it("drops an approval for a moment that is no longer recommended", () => {
    const pruned = pruneGalleryDecisions(
      {
        decisions: {
          enc_old: "approved",
          enc_keep: "approved",
          enc_pass: "passed",
        },
        undoStack: [{ momentId: "enc_old", previous: null }],
        edits: {},
        mode: "grid",
        queue: "recommended",
      },
      [
        moment({ momentId: "enc_keep", category: "Recommended" }),
        moment({ momentId: "enc_review", category: "Needs Review" }),
      ],
    );
    expect(pruned.decisions).toEqual({ enc_keep: "approved" });
    expect(pruned.undoStack).toEqual([]);
  });

  it("uses in-range transcript when the saved title is eligibility text", () => {
    const saved = project([
      moment({
        momentId: "enc_speech",
        category: "Recommended",
        quote: "A significant visual change is eligible without speech.",
        explanation: "A significant visual change is eligible without speech.",
        startMs: 1000,
        endMs: 4000,
      }),
    ]);
    const cards = galleryCardsFromProject(
      saved,
      readGalleryState("proj_gallery", memoryStorage()),
    );
    expect(cards[0]?.title).toBe("wait what");
  });

  it("maps scanner moments onto library encounter ids", () => {
    expect(libraryItemIdForMoment("enc_job-1-lf-visual-11000")).toBe(
      "encounter:job-1-lf-visual-11000",
    );
    expect(libraryItemIdForMoment("scout_1")).toBeNull();
  });
});

describe("results gallery review persistence", () => {
  it("persists approve, pass, and undo across restart", () => {
    const storage = memoryStorage();
    let state = readGalleryState("proj_gallery", storage);
    state = applyGalleryDecision(state, "enc_a", "approved");
    state = applyGalleryDecision(state, "enc_b", "passed");
    writeGalleryState("proj_gallery", state, storage);
    const restored = readGalleryState("proj_gallery", storage);
    expect(restored.decisions).toEqual({ enc_a: "approved", enc_b: "passed" });
    const cards = galleryCardsFromProject(
      project([
        moment({ momentId: "enc_a", category: "Recommended", startMs: 1000, endMs: 8000 }),
        moment({ momentId: "enc_b", category: "Recommended", startMs: 12000, endMs: 18000 }),
      ]),
      restored,
    );
    expect(visibleGalleryCards(cards, "recommended").map((card) => card.momentId)).toEqual(["enc_a"]);
    expect(visibleGalleryCards(cards, "passed").map((card) => card.momentId)).toEqual(["enc_b"]);
    const undone = undoGalleryDecision(restored);
    expect(undone.decisions).toEqual({ enc_a: "approved" });
    expect(libraryDecisionForGallery("passed")).toBe("rejected");
    expect(libraryDecisionForGallery(null)).toBeNull();
  });

  it("maps swipe right to approve and swipe left to pass", () => {
    expect(swipeDecisionFromDelta(90)).toBe("approved");
    expect(swipeDecisionFromDelta(-90)).toBe("passed");
    expect(swipeDecisionFromDelta(10)).toBeNull();
  });
});

describe("results gallery composition and playback bounds", () => {
  it("defaults vertical preview to accepted Floating Webcam when geometry exists", () => {
    const composition = defaultGalleryComposition(media());
    expect(composition.layout).toBe("floating");
    expect(composition.facecam).toBe("78,8,18,24");
    expect(composition.cameraShape).toBe("circular");
  });

  it("keeps Floating Webcam when webcam geometry is missing", () => {
    const composition = defaultGalleryComposition(media({ webcamGeometry: null }));
    expect(composition.layout).toBe("floating");
    expect(composition.facecam).toBe("");
    const edit = defaultCardEdit(
      moment({ momentId: "enc_a", category: "Recommended" }),
      media({ webcamGeometry: null }),
    );
    expect(galleryAssemblyLayout(edit, media({ webcamGeometry: null }), "vertical").layout).toBe(
      "floating",
    );
  });

  it("keeps Floating Webcam when stored webcam confidence is unreliable", () => {
    const composition = defaultGalleryComposition(
      media({
        webcamGeometry: {
          crop: "78,8,18,24",
          shape: "circular",
          corner: "top-right",
          confidence: "low",
          source: "detected",
        },
      }),
    );
    expect(composition.layout).toBe("floating");
    expect(composition.facecam).toBe("");
  });

  it("applies recovered geometry without changing trim, approval, or layout choice", () => {
    const storage = memoryStorage();
    const missing = media({ webcamGeometry: null });
    const recovered = media({
      webcamGeometry: {
        crop: "74,68,22,24",
        shape: "rectangular",
        corner: "bottom-right",
        confidence: "medium",
        source: "detected",
      },
    });
    const sourceMoment = moment({
      momentId: "enc_a",
      category: "Recommended",
      startMs: 1000,
      endMs: 8000,
    });
    const trimmed = persistGalleryEdit(
      {
        decisions: { enc_a: "approved" },
        undoStack: [],
        edits: {},
        mode: "grid",
        queue: "recommended",
      },
      "enc_a",
      {
        ...defaultCardEdit(sourceMoment, missing),
        startMs: 1500,
        endMs: 7200,
      },
      missing,
    );
    writeGalleryState("proj_gallery", trimmed, storage);
    const before = galleryCardsFromProject(
      project([sourceMoment], [missing]),
      readGalleryState("proj_gallery", storage),
    );
    expect(before[0]?.edit.startMs).toBe(1500);
    expect(before[0]?.edit.endMs).toBe(7200);
    expect(before[0]?.decision).toBe("approved");
    expect(before[0]?.edit.facecam).toBe("");
    const after = galleryCardsFromProject(
      project([sourceMoment], [recovered]),
      readGalleryState("proj_gallery", storage),
    );
    expect(after[0]?.edit.startMs).toBe(1500);
    expect(after[0]?.edit.endMs).toBe(7200);
    expect(after[0]?.decision).toBe("approved");
    expect(after[0]?.edit.layout).toBe("floating");
    expect(after[0]?.edit.facecam).toBe("74,68,22,24");
    const floating = galleryAssemblyLayout(after[0]!.edit, recovered, "vertical");
    expect(previewAndRenderSpec(floating).layout).toBe("floating");
    expect(previewAndRenderSpec(floating).facecam).toBe("74,68,22,24");
    const balanced = applyGalleryWebcamLayout(after[0]!.edit, "balanced", "74,68,22,24");
    expect(
      previewAndRenderSpec(
        galleryAssemblyLayout(balanced.edit, recovered, "vertical"),
      ).layout,
    ).toBe("balanced");
    const gameplay = applyGalleryWebcamLayout(after[0]!.edit, "gameplay", "");
    expect(
      previewAndRenderSpec(
        galleryAssemblyLayout(gameplay.edit, recovered, "vertical"),
      ).layout,
    ).toBe("gameplay");
    expect(galleryAssemblyLayout(after[0]!.edit, recovered, "horizontal").layout).toBe(
      "full",
    );
  });

  it("keeps preview and export on the same portrait composition spec", () => {
    const stored = media();
    const floating = galleryAssemblyLayout(
      defaultCardEdit(moment({ momentId: "enc_a", category: "Recommended" }), stored),
      stored,
      "vertical",
    );
    const preview = previewAndRenderSpec(floating);
    expect(preview.layout).toBe("floating");
    expect(preview.facecam).toBe("78,8,18,24");
    const balancedEdit = applyGalleryWebcamLayout(
      defaultCardEdit(moment({ momentId: "enc_a", category: "Recommended" }), stored),
      "balanced",
      "78,8,18,24",
    );
    expect(
      previewAndRenderSpec(
        galleryAssemblyLayout(balancedEdit.edit, stored, "vertical"),
      ).layout,
    ).toBe("balanced");
    const gameplayEdit = applyGalleryWebcamLayout(
      defaultCardEdit(
        moment({ momentId: "enc_a", category: "Recommended" }),
        media({ webcamGeometry: null }),
      ),
      "gameplay",
      "",
    );
    expect(
      previewAndRenderSpec(
        galleryAssemblyLayout(
          gameplayEdit.edit,
          media({ webcamGeometry: null }),
          "vertical",
        ),
      ).layout,
    ).toBe("gameplay");
  });

  it("uses Gameplay Only only after the creator selects it", () => {
    const start = defaultCardEdit(
      moment({ momentId: "enc_a", category: "Recommended" }),
      media({ webcamGeometry: null }),
    );
    const silent = sanitizeGalleryCardEdit(
      { ...start, layout: "gameplay" },
      media({ webcamGeometry: null }),
    );
    expect(silent.layout).toBe("floating");
    const chosen = applyGalleryWebcamLayout(start, "gameplay", "");
    expect(chosen.edit.layout).toBe("gameplay");
    expect(chosen.edit.layoutChoice).toBe("creator");
    expect(
      galleryAssemblyLayout(chosen.edit, media({ webcamGeometry: null }), "vertical").layout,
    ).toBe("gameplay");
  });

  it("applies captions from existing sourceWords", () => {
    const frame = galleryCaptionFrame({
      segments: project([]).transcript.segments,
      startMs: 1000,
      endMs: 8000,
      timeMs: 1200,
      captionsEnabled: true,
      fallbackText: "Shield hold",
    });
    expect(frame?.activeWord).toBe("wait");
    expect(
      galleryCaptionFrame({
        segments: project([]).transcript.segments,
        startMs: 1000,
        endMs: 8000,
        timeMs: 1200,
        captionsEnabled: false,
        fallbackText: "Shield hold",
      }),
    ).toBeNull();
    expect(
      galleryCaptionFrame({
        segments: [],
        startMs: 1000,
        endMs: 8000,
        timeMs: 1200,
        captionsEnabled: true,
        fallbackText: "A significant visual change",
      }),
    ).toBeNull();
  });

  it("uses loopback playback and one active player with a bounded preview cache", () => {
    const playback = resolveGalleryPlayback({
      media: media(),
      startMs: 1000,
      endMs: 8000,
      previewOrigin: "http://127.0.0.1:9",
      dataDir: "C:\\data",
    });
    expect(playback.src).toContain("/v/");
    expect(playback.range).toEqual({ startSec: 1, endSec: 8 });
    expect(GALLERY_ACTIVE_PLAYER_CAP).toBe(1);
    expect(countActiveGalleryPlayers(["enc_a"])).toBe(1);
    expect(countActiveGalleryPlayers(["enc_a", "enc_a"])).toBe(1);
    let cache = createGalleryPreviewCache();
    cache = boundGalleryPreviewCache(cache, 0, "win-0.mp4", 1);
    cache = boundGalleryPreviewCache(cache, 30_000, "win-1.mp4", 2);
    cache = boundGalleryPreviewCache(cache, 60_000, "win-2.mp4", 3);
    cache = boundGalleryPreviewCache(cache, 90_000, "win-3.mp4", 4);
    expect(cache.entries).toHaveLength(GALLERY_PREVIEW_CACHE_CAP);
    expect(lookupGalleryPreviewCache(cache, 1000)).toBeNull();
    expect(lookupGalleryPreviewCache(cache, 91_000)).toBe("win-3.mp4");
    expect(lookupGalleryPreviewCache(cache, 91_000, 121_000)).toBeNull();
  });

  it("requests a bounded preview window for heavy recordings", () => {
    const playback = resolveGalleryPlayback({
      media: media({
        probe: {
          durationMs: 3_600_000,
          width: 1920,
          height: 1080,
          frameRate: 60,
          videoCodec: "h264",
          audioCodec: "aac",
          sizeBytes: 9_000_000_000,
        },
        sourceBytes: 9_000_000_000,
      }),
      startMs: 45_000,
      endMs: 55_000,
      previewOrigin: "http://127.0.0.1:9",
      dataDir: "C:\\data",
    });
    expect(playback.needsPreviewWindow).toBe(true);
    expect(playback.src).toBe("");
  });

  it("does not reuse a preview window that only covers a later card start", () => {
    const heavy = media({
      previewPath: "C:\\data\\preview_window_v2_12000.mp4",
      previewWindowStartMs: 12_000,
      previewWindows: [
        {
          windowStartMs: 12_000,
          path: "C:\\data\\preview_window_v2_12000.mp4",
        },
      ],
      probe: {
        durationMs: 3_600_000,
        width: 1920,
        height: 1080,
        frameRate: 60,
        videoCodec: "h264",
        audioCodec: "aac",
        sizeBytes: 9_000_000_000,
      },
      sourceBytes: 9_000_000_000,
    });
    const first = resolveGalleryPlayback({
      media: heavy,
      startMs: 12_000,
      endMs: 22_000,
      previewOrigin: "http://127.0.0.1:9",
      dataDir: "C:\\data",
    });
    const second = resolveGalleryPlayback({
      media: heavy,
      startMs: 35_000,
      endMs: 45_000,
      previewOrigin: "http://127.0.0.1:9",
      dataDir: "C:\\data",
      cachedPreviewPath: heavy.previewPath,
      cachedPreviewWindowStartMs: 12_000,
    });
    expect(first.needsPreviewWindow).toBe(false);
    expect(first.src).toContain("preview_window_v2_12000.mp4");
    expect(first.range.startSec).toBe(0);
    expect(second.needsPreviewWindow).toBe(true);
    expect(second.src).toBe("");
    expect(second.sourcePath).not.toBe(first.sourcePath);
  });

  it("asks for a covering window again after the previous window is evicted", () => {
    const heavy = media({
      previewPath: "C:\\data\\preview_window_v2_18400.mp4",
      previewWindowStartMs: 18_400,
      previewWindows: [
        {
          windowStartMs: 18_400,
          path: "C:\\data\\preview_window_v2_18400.mp4",
        },
      ],
      probe: {
        durationMs: 3_600_000,
        width: 1920,
        height: 1080,
        frameRate: 60,
        videoCodec: "h264",
        audioCodec: "aac",
        sizeBytes: 9_000_000_000,
      },
      sourceBytes: 9_000_000_000,
    });
    const covered = resolveGalleryPlayback({
      media: heavy,
      startMs: 18_400,
      endMs: 27_900,
      previewOrigin: "http://127.0.0.1:9",
      dataDir: "C:\\data",
    });
    const evicted = resolveGalleryPlayback({
      media: {
        ...heavy,
        previewPath: "C:\\data\\preview_window_v2_91000.mp4",
        previewWindowStartMs: 91_000,
        previewWindows: [
          {
            windowStartMs: 91_000,
            path: "C:\\data\\preview_window_v2_91000.mp4",
          },
        ],
      },
      startMs: 18_400,
      endMs: 27_900,
      previewOrigin: "http://127.0.0.1:9",
      dataDir: "C:\\data",
    });
    expect(covered.needsPreviewWindow).toBe(false);
    expect(evicted.needsPreviewWindow).toBe(true);
    expect(evicted.src).toBe("");
  });


  it("keeps still cache keys distinct for two cards on the same recording", () => {
    const left = galleryThumbnailCacheKey({
      projectId: "proj_unseen",
      momentId: "card-a",
      aspect: "horizontal",
      startMs: 12_000,
      endMs: 22_000,
      layout: "full",
    });
    const right = galleryThumbnailCacheKey({
      projectId: "proj_unseen",
      momentId: "card-b",
      aspect: "horizontal",
      startMs: 35_000,
      endMs: 45_000,
      layout: "full",
    });
    expect(left).not.toBe(right);
  });
});

describe("results gallery quick edit and export plan", () => {
  it("persists trim and caption edits without encoding", () => {
    const storage = memoryStorage();
    const cardEdit = defaultCardEdit(
      moment({ momentId: "enc_a", category: "Recommended" }),
      media(),
    );
    const next = persistGalleryEdit(readGalleryState("proj_gallery", storage), "enc_a", {
      ...cardEdit,
      startMs: 1500,
      endMs: 7000,
      captionsEnabled: false,
    });
    writeGalleryState("proj_gallery", next, storage);
    const restored = readGalleryState("proj_gallery", storage);
    expect(restored.edits.enc_a.startMs).toBe(1500);
    expect(restored.edits.enc_a.captionsEnabled).toBe(false);
  });

  it("persists webcam drag placement into the shared preview and export layout", () => {
    const storage = memoryStorage();
    const cardEdit = defaultCardEdit(
      moment({ momentId: "enc_a", category: "Recommended" }),
      media(),
    );
    const next = persistGalleryEdit(readGalleryState("proj_gallery", storage), "enc_a", {
      ...cardEdit,
      cameraSize: 28,
      cameraX: 12,
      cameraY: 70,
      placementMode: "manual",
    });
    writeGalleryState("proj_gallery", next, storage);
    const restored = readGalleryState("proj_gallery", storage);
    const layout = galleryAssemblyLayout(restored.edits.enc_a, media(), "vertical");
    expect(layout.cameraSize).toBe(28);
    expect(layout.cameraX).toBe(12);
    expect(layout.cameraY).toBe(70);
    expect(layout.placementMode).toBe("manual");
    expect(galleryAssemblyLayout(restored.edits.enc_a, media(), "horizontal").layout).toBe(
      "full",
    );
  });

  it("reuses gallery webcam placement for Media Library preview and export", () => {
    const storage = memoryStorage();
    writeGalleryState(
      "proj_lib",
      persistGalleryEdit(readGalleryState("proj_lib", storage), "enc_fixture", {
        startMs: 10000,
        endMs: 14000,
        captionsEnabled: true,
        layout: "floating",
        facecam: "82.5,3.3333,15,20",
        cameraSize: 28,
        cameraX: 12,
        cameraY: 70,
        placementMode: "manual",
      }),
      storage,
    );
    const composition = librarySharedComposition({
      item: {
        id: "encounter:fixture",
        kind: "encounter",
        title: "Source encounter",
        sourcePath: "/tmp/source.mp4",
        projectId: "proj_lib",
        mediaId: "media_1",
        width: null,
        height: null,
        durationMs: 4000,
        favorite: false,
        trashedAt: null,
        createdAt: "2026-11-30T00:00:00.000Z",
        missing: false,
        webcamGeometry: {
          crop: "82.5,3.3333,15,20",
          shape: "circular",
          corner: "top-right",
          confidence: "medium",
          source: "detected",
        },
        encounter: {
          id: "fixture",
          startSec: 10,
          endSec: 14,
          outcome: "needs-review",
          reason: "Unconfirmed",
        },
      },
      layout: "floating",
      facecam: "82.5,3.3333,15,20",
      aspect: "vertical",
      storage,
    });
    expect(composition.layout).toBe("floating");
    expect(composition.cameraSize).toBe(28);
    expect(composition.cameraX).toBe(12);
    expect(composition.cameraY).toBe(70);
    expect(composition.placementMode).toBe("manual");
  });

  it("persists a Media Library webcam drag into the shared gallery composition", () => {
    const storage = memoryStorage();
    const item = {
      id: "encounter:fixture",
      kind: "encounter" as const,
      title: "Source encounter",
      sourcePath: "/tmp/source.mp4",
      projectId: "proj_lib",
      mediaId: "media_1",
      width: null,
      height: null,
      durationMs: 4000,
      favorite: false,
      trashedAt: null,
      createdAt: "2026-11-30T00:00:00.000Z",
      missing: false,
      webcamGeometry: {
        crop: "82.5,3.3333,15,20",
        shape: "circular" as const,
        corner: "top-right" as const,
        confidence: "medium" as const,
        source: "detected" as const,
      },
      encounter: {
        id: "fixture",
        startSec: 10,
        endSec: 14,
        outcome: "needs-review" as const,
        reason: "Unconfirmed",
      },
    };
    const current = librarySharedComposition({
      item,
      layout: "floating",
      facecam: "82.5,3.3333,15,20",
      aspect: "vertical",
      storage,
    });
    persistLibraryGalleryCamera(
      item,
      { cameraSize: 28, cameraX: 12, cameraY: 70 },
      current,
      storage,
    );
    const composition = librarySharedComposition({
      item,
      layout: "floating",
      facecam: "82.5,3.3333,15,20",
      aspect: "vertical",
      storage,
    });
    expect(composition.cameraSize).toBe(28);
    expect(composition.cameraX).toBe(12);
    expect(composition.cameraY).toBe(70);
    expect(composition.placementMode).toBe("manual");
  });

  it("reuses accepted vertical layouts and keeps horizontal full on export", () => {
    const start = defaultCardEdit(
      moment({ momentId: "enc_a", category: "Recommended" }),
      media(),
    );
    const balanced = applyGalleryWebcamLayout(start, "balanced", "78,8,18,24");
    expect(balanced.edit.layout).toBe("balanced");
    expect(
      galleryExportLayout(
        balanced.edit.layout,
        "vertical",
        balanced.edit.facecam,
        media().webcamGeometry,
      ),
    ).toBe("balanced");
    expect(galleryExportLayout(balanced.edit.layout, "horizontal")).toBe("full");
  });

  it("never exports Horizontal Full as a vertical clip", () => {
    expect(galleryExportLayout("full", "vertical", "78,8,18,24", media().webcamGeometry)).toBe(
      "floating",
    );
    expect(galleryExportLayout("full", "vertical", "", null)).toBe("floating");
    expect(
      galleryExportLayout("full", "vertical", "78,8,18,24", {
        crop: "78,8,18,24",
        shape: "circular",
        corner: "top-right",
        confidence: "low",
        source: "detected",
      }),
    ).toBe("floating");
    const persisted = galleryCardsFromProject(
      project([moment({ momentId: "enc_a", category: "Recommended" })]),
      persistGalleryEdit(
        readGalleryState("proj_gallery", memoryStorage()),
        "enc_a",
        {
          startMs: 1000,
          endMs: 8000,
          captionsEnabled: true,
          layout: "full",
          facecam: "",
        },
        media(),
      ),
    );
    expect(persisted[0]?.edit.layout).toBe("floating");
  });

  it("exports the selection, otherwise approved clips", () => {
    const state = applyGalleryDecision(
      readGalleryState("proj_gallery", memoryStorage()),
      "enc_a",
      "approved",
    );
    const cards = galleryCardsFromProject(
      project([
        moment({ momentId: "enc_a", category: "Recommended", startMs: 1000, endMs: 8000 }),
        moment({ momentId: "enc_b", category: "Recommended", startMs: 12000, endMs: 18000 }),
      ]),
      state,
    );
    expect(galleryBatchExportIds(cards, ["enc_b"])).toEqual(["enc_b"]);
    expect(galleryBatchExportIds(cards, [])).toEqual(["enc_a"]);
  });

  it("keeps Quick Edit trim inside a compact window around the clip", () => {
    expect(
      galleryTrimWindow({
        startMs: 12_000,
        endMs: 18_000,
        durationMs: 1_800_000,
      }),
    ).toEqual({ minMs: 6_000, maxMs: 24_000 });
    expect(
      galleryTrimWindow({
        startMs: 1_000,
        endMs: 6_000,
        durationMs: 120_000,
      }),
    ).toEqual({ minMs: 0, maxMs: 11_000 });
  });

  it("keeps Floating Webcam selected when webcam extraction is uncertain", () => {
    const start = defaultCardEdit(
      moment({ momentId: "enc_a", category: "Recommended" }),
      media({ webcamGeometry: null }),
    );
    const next = applyGalleryWebcamLayout(start, "floating", "");
    expect(next.edit.layout).toBe("floating");
    expect(
      galleryAssemblyLayout(next.edit, media({ webcamGeometry: null }), "vertical").layout,
    ).toBe("floating");
  });

  it("consolidates near-identical windows without dropping distinct events", () => {
    const cards = galleryCardsFromProject(
      project([
        moment({ momentId: "enc_a", category: "Needs Review", startMs: 1000, endMs: 8000 }),
        moment({ momentId: "enc_b", category: "Recommended", startMs: 1100, endMs: 8050 }),
        moment({ momentId: "enc_c", category: "Recommended", startMs: 20000, endMs: 26000 }),
      ]),
      readGalleryState("proj_gallery", memoryStorage()),
    );
    expect(cards.map((card) => card.momentId)).toEqual(["enc_b", "enc_c"]);
    const distinct = galleryCardsFromProject(
      project([
        moment({
          momentId: "enc_keep_a",
          category: "Recommended",
          quote: "Clutch",
          startMs: 1000,
          endMs: 8000,
        }),
        moment({
          momentId: "enc_keep_b",
          category: "Needs Review",
          quote: "Maybe",
          startMs: 1000,
          endMs: 8000,
        }),
      ]),
      readGalleryState("proj_gallery", memoryStorage()),
    );
    expect(distinct.map((card) => card.momentId)).toEqual(["enc_keep_a", "enc_keep_b"]);
  });

  it("pages a 310-moment gallery without mounting every card player", () => {
    const moments = Array.from({ length: 310 }, (_, index) =>
      moment({
        momentId: `enc_${index}`,
        category: index < 40 ? "Recommended" : "Needs Review",
        startMs: index * 1000,
        endMs: index * 1000 + 4000,
      }),
    );
    const cards = galleryCardsFromProject(
      project(moments),
      readGalleryState("proj_gallery", memoryStorage()),
    );
    expect(cards).toHaveLength(310);
    expect(visibleGalleryCards(cards, "recommended")).toHaveLength(40);
    expect(visibleGalleryCards(cards, "needs-review")).toHaveLength(270);
    expect(paginateGalleryCards(visibleGalleryCards(cards, "needs-review"), 0)).toHaveLength(
      GALLERY_PAGE_SIZE,
    );
    expect(countActiveGalleryPlayers([])).toBe(0);
  });
});
