import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => `asset://${path}`,
}));

vi.mock("../api", () => ({
  decideHighlight: vi.fn(async () => ({ folders: [], items: [], memberships: [] })),
  exportScannerEncounter: vi.fn(async () => undefined),
  revealLibraryAsset: vi.fn(async () => undefined),
  saveHighlightBounds: vi.fn(async () => ({ folders: [], items: [], memberships: [] })),
  preparePlayback: vi.fn(async (path: string) => path),
}));

import { exportScannerEncounter } from "../api";
import { ResultsGalleryView } from "./ResultsGalleryView";
import type { Moment, Project } from "../types";

function moment(id: string, category: string, quote: string, startMs = 1000): Moment {
  return {
    momentId: id,
    mediaId: "media_1",
    startMs,
    endMs: startMs + 5000,
    usableMs: 5000,
    category,
    quote,
    explanation: quote,
    previewPath: null,
    scores: {
      hookStrength: 0.8,
      emotion: 0.7,
      clarity: 0.8,
      payoff: 0.8,
      pacing: 0.5,
      standaloneContext: 0.7,
    },
  };
}

function galleryProject(): Project {
  return {
    schemaVersion: 1,
    projectId: "proj_gallery_view",
    name: "Gallery view",
    ownerId: "owner",
    createdAt: "2026-12-18T00:00:00.000Z",
    updatedAt: "2026-12-18T00:00:00.000Z",
    media: [
      {
        mediaId: "media_1",
        originalPath: "C:\\data\\clip.mp4",
        fileName: "clip.mp4",
        proxyPath: null,
        audioPath: null,
        thumbnailPath: null,
        previewPath: null,
        waveform: [],
        probe: {
          durationMs: 120000,
          width: 1920,
          height: 1080,
          frameRate: 60,
          videoCodec: "h264",
          audioCodec: "aac",
          sizeBytes: 12000000,
        },
        importedAt: "2026-12-18T00:00:00.000Z",
        sourceBytes: 12000000,
        scenes: [],
        silences: [],
        webcamGeometry: {
          crop: "78,8,18,24",
          shape: "circular",
          corner: "top-right",
          confidence: "high",
          source: "detected",
        },
      },
    ],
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
    moments: [
      moment("enc_rec", "Recommended", "Clutch finish", 1000),
      moment("enc_need", "Needs Review", "Maybe later", 20000),
    ],
    jobs: [],
    actions: [],
    exports: [],
    brandProfile: {},
    tippyContext: { privacyMode: "local_first", versions: [] },
  };
}

function renderGallery(project: Project = galleryProject()) {
  return render(
    <ResultsGalleryView
      project={project}
      previewOrigin="http://127.0.0.1:9"
      dataDir={"C:\\data"}
      onExportAssembly={async () => project}
    />,
  );
}

describe("ResultsGalleryView", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => Promise.resolve());
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("defaults to a recommended grid and keeps Needs Review optional", () => {
    renderGallery();
    expect(screen.getByTestId("results-gallery")).toBeTruthy();
    expect(screen.getByTestId("gallery-grid")).toBeTruthy();
    expect(screen.getByTestId("gallery-card-enc_rec")).toBeTruthy();
    expect(screen.queryByTestId("gallery-card-enc_need")).toBeNull();
    expect(screen.queryByText("One active player")).toBeNull();
    expect(screen.queryByText(/accepted portrait layouts/i)).toBeNull();
    fireEvent.click(screen.getByTestId("gallery-queue-needs-review"));
    expect(screen.getByTestId("gallery-card-enc_need")).toBeTruthy();
    expect(screen.queryByTestId("gallery-card-enc_rec")).toBeNull();
  });

  it("shows a preparation state instead of a black placeholder", () => {
    renderGallery();
    expect(screen.getByTestId("gallery-thumb-preparing-enc_rec").textContent).toMatch(
      /Preparing preview/i,
    );
  });

  it("shows a unique clip still instead of staying on Preparing preview", () => {
    const project = galleryProject();
    project.moments[0]!.previewPath = "C:\\data\\clip-rec.jpg";
    renderGallery(project);
    expect(screen.queryByTestId("gallery-thumb-preparing-enc_rec")).toBeNull();
    expect(document.querySelector(".results-gallery-thumb img")).toBeTruthy();
    expect(document.querySelector("[data-gallery-capture='true']")).toBeTruthy();
  });

  it("keeps the horizontal gallery on unique source stills", () => {
    const project = galleryProject();
    project.moments[0]!.previewPath = "C:\\data\\clip-rec.jpg";
    renderGallery(project);
    fireEvent.click(screen.getByTestId("gallery-browse-horizontal"));
    expect(screen.getByTestId("gallery-grid").getAttribute("data-aspect")).toBe(
      "horizontal",
    );
    expect(document.querySelector(".results-gallery-thumb img")).toBeTruthy();
    expect(screen.getByTestId("gallery-layout-enc_rec").textContent).toBe(
      "Horizontal",
    );
  });

  it("hides engine hashes and paths when Generate is unavailable", () => {
    render(
      <ResultsGalleryView
        project={galleryProject()}
        previewOrigin=""
        engineIdentity={{
          expectedSha: "0292bab5f7ae8ae8598ca1216543e140832d04a1",
          actualSha: "29340c3be702b5d98c424b8800745e3643491542",
          loadedRoot: "E:\\streamerstipReact-phase33-offline-29340c3",
          canonicalRoot: "E:\\streamerstipReact-phase33-offline-29340c3",
          source: "env",
          matches: false,
          refuseMessage:
            "Generate refused: loaded engine SHA does not match expected.\nexpected: 0292bab5f7ae8ae8598ca1216543e140832d04a1\nactual:   29340c3be702b5d98c424b8800745e3643491542\nloaded:   E:\\streamerstipReact-phase33-offline-29340c3",
        }}
        onExportAssembly={async () => galleryProject()}
      />,
    );
    const notice = screen.getByTestId("gallery-engine-unavailable");
    expect(notice.textContent).toContain("Open Settings");
    expect(notice.textContent).not.toContain("0292bab5");
    expect(notice.textContent).not.toContain("5e9fb55e");
    expect(notice.textContent).not.toContain("05baf90e");
    expect(notice.textContent).not.toContain("53a626b4");
    expect(notice.textContent).not.toContain("23e1295f");
    expect(notice.textContent).not.toContain("29340c3");
    expect(notice.textContent).not.toContain("E:\\");
  });

  it("keeps Needs Review on its queue and shows a saved canonical count", () => {
    const project = galleryProject();
    project.canonicalHighlights = {
      schemaVersion: 1,
      groups: [
        {
          representativeId: "enc_rec",
          memberIds: ["enc_rec"],
        },
        {
          representativeId: "enc_need",
          memberIds: ["enc_need"],
        },
      ],
    };
    renderGallery(project);
    expect(screen.getByTestId("gallery-queue-needs-review").textContent).toMatch(
      /Needs Review \(1\)/,
    );
    fireEvent.click(screen.getByTestId("gallery-queue-needs-review"));
    expect(screen.getByTestId("gallery-card-enc_need")).toBeTruthy();
  });

  it("uses a neutral title instead of an internal visual-beat label", () => {
    const project = galleryProject();
    project.moments[0]!.quote = "Unexpected visual beat";
    project.moments[0]!.explanation =
      "A significant visual change is eligible without speech.";
    project.moments[0]!.startMs = 4500;
    project.moments[0]!.endMs = 11500;
    renderGallery(project);
    expect(screen.getByText("Clip at 0:05")).toBeTruthy();
    expect(screen.queryByText("Unexpected visual beat")).toBeNull();
  });

  it("prepares a recommended preview window without playing the card", async () => {
    vi.useFakeTimers();
    const project = galleryProject();
    project.media[0]!.probe = {
      durationMs: 3_600_000,
      width: 1920,
      height: 1080,
      frameRate: 60,
      videoCodec: "h264",
      audioCodec: "aac",
      sizeBytes: 9_000_000_000,
    };
    project.media[0]!.sourceBytes = 9_000_000_000;
    const onRequestPreviewWindow = vi.fn(async () => undefined);
    render(
      <ResultsGalleryView
        project={project}
        previewOrigin="http://127.0.0.1:9"
        dataDir={"C:\\data"}
        onRequestPreviewWindow={onRequestPreviewWindow}
        onExportAssembly={async () => project}
      />,
    );
    await vi.waitFor(() => {
      expect(onRequestPreviewWindow).toHaveBeenCalled();
    });
    expect(screen.queryByTestId("gallery-active-preview")).toBeNull();
    vi.useRealTimers();
  });

  it("does not reuse the recording still or eligibility titles on gallery cards", () => {
    const project = galleryProject();
    project.media[0]!.thumbnailPath = "C:\\data\\thumb.png";
    project.moments[0]!.quote =
      "A significant visual change is eligible without speech.";
    project.moments[0]!.explanation =
      "A significant visual change is eligible without speech.";
    project.moments[0]!.previewPath = "C:\\data\\thumb.png";
    project.moments[0]!.startMs = 164000;
    project.moments[0]!.endMs = 174000;
    renderGallery(project);
    expect(screen.getByText("Clip at 2:44")).toBeTruthy();
    expect(
      screen.queryByText("A significant visual change is eligible without speech."),
    ).toBeNull();
    expect(screen.getByTestId("gallery-thumb-preparing-enc_rec")).toBeTruthy();
    expect(document.querySelector(".results-gallery-thumb img")).toBeNull();
  });

  it("mounts only one active player and applies vertical composition", () => {
    renderGallery();
    expect(document.querySelectorAll("[data-testid='gallery-active-preview'] video")).toHaveLength(0);
    fireEvent.click(screen.getByTestId("gallery-play-enc_rec"));
    expect(document.querySelectorAll("[data-testid='gallery-active-preview'] video")).toHaveLength(1);
    expect(screen.getByTestId("gallery-active-player-count").textContent).toBe("1");
    expect(screen.getByTestId("editor-vertical-preview").getAttribute("data-layout")).toBe(
      "floating",
    );
    expect(screen.getByTestId("gallery-caption")).toBeTruthy();
    expect(screen.getByTestId("gallery-grid").getAttribute("data-aspect")).toBe("vertical");
    expect(screen.getByRole("group", { name: "Clip playback" })).toBeTruthy();
    expect(
      screen.getByTestId("gallery-active-preview").querySelector(".results-gallery-stage"),
    ).toBeTruthy();
    expect(
      screen
        .getByTestId("gallery-active-preview")
        .querySelector(".results-gallery-stage .clip-range-controls"),
    ).toBeNull();
  });

  it("exports the selected cards instead of only approved cards", async () => {
    renderGallery();
    fireEvent.click(screen.getByTestId("gallery-select-enc_rec"));
    fireEvent.click(screen.getByTestId("gallery-batch-export"));
    expect(screen.getByTestId("gallery-export-confirm").textContent).toMatch(
      /Export 1 clip/,
    );
    fireEvent.click(screen.getByTestId("gallery-export-confirm-go"));
    await waitFor(() => {
      expect(exportScannerEncounter).toHaveBeenCalledWith(
        expect.objectContaining({ itemId: "encounter:rec" }),
      );
    });
  });

  it("watches a clip when the card itself is clicked", () => {
    renderGallery();
    fireEvent.click(screen.getByTestId("gallery-card-enc_rec"));
    expect(screen.getByTestId("gallery-active-preview")).toBeTruthy();
    expect(screen.getByTestId("gallery-mode-grid")).toBeTruthy();
    expect(screen.getByTestId("gallery-mode-swipe")).toBeTruthy();
  });

  it("switches card geometry to 16:9 and keeps the selected clip", () => {
    renderGallery();
    fireEvent.click(screen.getByTestId("gallery-play-enc_rec"));
    fireEvent.click(screen.getByTestId("gallery-browse-horizontal"));
    expect(screen.getByTestId("gallery-grid").getAttribute("data-aspect")).toBe("horizontal");
    expect(screen.getByTestId("gallery-active-preview").className).toContain("is-horizontal");
    expect(screen.getByTestId("gallery-layout-enc_rec").textContent).toBe("Horizontal");
    fireEvent.click(screen.getByTestId("gallery-browse-vertical"));
    expect(screen.getByTestId("gallery-active-preview").className).toContain("is-vertical");
    expect(screen.getByTestId("gallery-card-enc_rec").className).toContain("is-active");
  });

  it("supports swipe approve, pass, undo, and persisted decisions", () => {
    const view = renderGallery();
    fireEvent.click(screen.getByTestId("gallery-mode-swipe"));
    expect(screen.getByTestId("gallery-swipe")).toBeTruthy();
    fireEvent.click(screen.getByTestId("gallery-swipe-approve"));
    fireEvent.click(screen.getByTestId("gallery-mode-grid"));
    expect(screen.getByTestId("gallery-player-bound").textContent).toContain("1 approved");
    fireEvent.click(screen.getByTestId("gallery-undo"));
    expect(screen.getByTestId("gallery-player-bound").textContent).toContain("0 approved");
    fireEvent.click(screen.getByTestId("gallery-mode-swipe"));
    fireEvent.click(screen.getByTestId("gallery-swipe-pass"));
    view.unmount();
    renderGallery();
    fireEvent.click(screen.getByTestId("gallery-mode-grid"));
    fireEvent.click(screen.getByTestId("gallery-queue-passed"));
    expect(screen.getByTestId("gallery-card-enc_rec")).toBeTruthy();
  });

  it("keeps Quick Edit webcam drag on the shared floating preview", () => {
    renderGallery();
    fireEvent.click(screen.getByTestId("gallery-edit-enc_rec"));
    const preview = screen.queryByTestId("editor-vertical-preview");
    if (preview) {
      expect(preview.getAttribute("data-layout")).toBe("floating");
      expect(preview.getAttribute("data-interactive-floating")).toBe("true");
    } else {
      expect(screen.getByTestId("gallery-preview-waiting")).toBeTruthy();
    }
    expect(screen.getByTestId("gallery-trim-labels").textContent).toMatch(/Start 0:01/);
    expect(screen.getByTestId("gallery-trim-labels").textContent).toMatch(/Duration/);
    expect(screen.getByTestId("gallery-trim-timeline")).toBeTruthy();
    expect(screen.getByTestId("gallery-layout-floating-webcam")).toBeTruthy();
    expect(screen.getByTestId("gallery-trim-start").getAttribute("max")).toBe("11000");
    expect(screen.getByTestId("gallery-trim-end").getAttribute("min")).toBe("0");
    expect(screen.queryByText(/Start \(ms\)/)).toBeNull();
    expect(screen.queryByText(/\(ms\)/)).toBeNull();
  });

  it("opens Quick Edit from Swipe Review", () => {
    renderGallery();
    fireEvent.click(screen.getByTestId("gallery-mode-swipe"));
    fireEvent.click(screen.getByTestId("gallery-swipe-edit"));
    expect(screen.getByTestId("gallery-quick-edit")).toBeTruthy();
    expect(screen.getByTestId("gallery-quick-edit-stage")).toBeTruthy();
  });

  it("opens Quick Edit for trim, captions, and webcam layouts", async () => {
    renderGallery();
    fireEvent.click(screen.getByTestId("gallery-edit-enc_rec"));
    expect(screen.getByTestId("gallery-quick-edit")).toBeTruthy();
    expect(screen.getByTestId("gallery-quick-edit-stage")).toBeTruthy();
    expect(screen.getByTestId("gallery-quick-edit-stage").querySelector(".results-gallery-preview")).toBeTruthy();
    fireEvent.change(screen.getByTestId("gallery-trim-start"), { target: { value: "1500" } });
    fireEvent.click(screen.getByTestId("gallery-captions-toggle"));
    fireEvent.click(screen.getByTestId("gallery-layout-balanced-split"));
    fireEvent.click(screen.getByTestId("gallery-edit-save"));
    await waitFor(() => {
      expect(screen.queryByTestId("gallery-quick-edit")).toBeNull();
    });
    expect(screen.queryByTestId("gallery-caption")).toBeNull();
    cleanup();
    renderGallery();
    fireEvent.click(screen.getByTestId("gallery-edit-enc_rec"));
    expect(screen.getByTestId("gallery-trim-start")).toHaveProperty("value", "1500");
    expect(screen.getByTestId("gallery-layout-balanced-split").className).toContain(
      "primary",
    );
  });

  it("keeps an inactive card still while another clip plays", () => {
    const project = galleryProject();
    project.moments.push(moment("enc_two", "Recommended", "Second finish", 12000));
    project.moments[2]!.previewPath = "C:\\data\\clip-two.jpg";
    renderGallery(project);
    expect(screen.getByTestId("gallery-card-enc_two").querySelector("img")).toBeTruthy();
    fireEvent.click(screen.getByTestId("gallery-play-enc_rec"));
    expect(screen.getByTestId("gallery-active-preview")).toBeTruthy();
    expect(screen.getByTestId("gallery-card-enc_two").querySelector("img")).toBeTruthy();
    expect(screen.getByTestId("gallery-active-player-count").textContent).toBe("1");
  });

  it("marks a failed still and continues capturing the next recommended card", async () => {
    const project = galleryProject();
    project.moments.push(moment("enc_two", "Recommended", "Second finish", 12000));
    renderGallery(project);
    const capture = document.querySelector("[data-gallery-capture='true']");
    expect(capture).toBeTruthy();
    fireEvent.error(capture!);
    await waitFor(() => {
      expect(screen.getByTestId("gallery-thumb-failed-enc_rec").textContent).toMatch(
        /Preview unavailable/i,
      );
    });
    expect(screen.getByTestId("gallery-thumb-preparing-enc_two")).toBeTruthy();
    expect(document.querySelectorAll("[data-gallery-capture='true']")).toHaveLength(1);
  });

  it("keeps Floating Webcam selected when detection is uncertain and asks for a webcam", () => {
    const project = galleryProject();
    project.media[0]!.webcamGeometry = {
      crop: "78,8,18,24",
      shape: "circular",
      corner: "top-right",
      confidence: "low",
      source: "detected",
    };
    renderGallery(project);
    fireEvent.click(screen.getByTestId("gallery-edit-enc_rec"));
    fireEvent.click(screen.getByTestId("gallery-layout-floating-webcam"));
    expect(screen.getByTestId("gallery-layout-floating-webcam").className).toContain("primary");
    expect(screen.getByTestId("gallery-webcam-needed").textContent).toMatch(/Select the webcam/i);
  });

  it("reaches export confirmation before starting an encode", async () => {
    renderGallery();
    fireEvent.click(screen.getByTestId("gallery-export-enc_rec"));
    expect(screen.getByTestId("gallery-export-confirm")).toBeTruthy();
    expect(screen.getByTestId("gallery-export-confirm").getAttribute("role")).toBe(
      "dialog",
    );
    expect(exportScannerEncounter).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("gallery-export-confirm-go"));
    await waitFor(() => {
      expect(exportScannerEncounter).toHaveBeenCalled();
    });
    expect(exportScannerEncounter).toHaveBeenCalledWith(
      expect.objectContaining({
        itemId: "encounter:rec",
        orientation: "vertical",
        layout: "floating",
        captions: true,
        cameraSize: 35,
        cameraX: 92,
        cameraY: 80,
      }),
    );
  });

  it("exports the persisted dragged webcam placement", async () => {
    localStorage.setItem(
      "tippy-results-gallery:proj_gallery_view",
      JSON.stringify({
        decisions: {},
        undoStack: [],
        edits: {
          enc_rec: {
            startMs: 1000,
            endMs: 6000,
            captionsEnabled: true,
            layout: "floating",
            facecam: "78,8,18,24",
            cameraSize: 28,
            cameraX: 12,
            cameraY: 70,
            placementMode: "manual",
          },
        },
        mode: "grid",
        queue: "recommended",
      }),
    );
    renderGallery();
    fireEvent.click(screen.getByTestId("gallery-export-enc_rec"));
    fireEvent.click(screen.getByTestId("gallery-export-confirm-go"));
    await waitFor(() => {
      expect(exportScannerEncounter).toHaveBeenCalled();
    });
    expect(exportScannerEncounter).toHaveBeenCalledWith(
      expect.objectContaining({
        itemId: "encounter:rec",
        orientation: "vertical",
        layout: "floating",
        cameraSize: 28,
        cameraX: 12,
        cameraY: 70,
        placementMode: "manual",
      }),
    );
  });

  it("asks for the webcam instead of center-cropping when geometry is missing", async () => {
    const project = galleryProject();
    project.media[0]!.webcamGeometry = null;
    renderGallery(project);
    fireEvent.click(screen.getByTestId("gallery-play-enc_rec"));
    expect(screen.getByTestId("gallery-active-preview").getAttribute("data-layout")).toBe(
      "source",
    );
    expect(
      screen.getByTestId("gallery-active-preview").querySelector(".results-gallery-source")
        ?.className,
    ).toContain("is-contained");
    expect(screen.getByTestId("gallery-layout-enc_rec").textContent).toBe("Floating Webcam");
    expect(screen.getByTestId("gallery-webcam-needed").textContent).toMatch(/Select the webcam/);
    expect(screen.queryByTestId("editor-vertical-preview")).toBeNull();
    fireEvent.click(screen.getByTestId("gallery-export-enc_rec"));
    fireEvent.click(screen.getByTestId("gallery-export-confirm-go"));
    await waitFor(() => {
      expect(screen.getAllByText(/Select the webcam/).length).toBeGreaterThan(0);
    });
    expect(exportScannerEncounter).not.toHaveBeenCalled();
  });

  it("does not preview a persisted Horizontal Full layout as a vertical clip", () => {
    localStorage.setItem(
      "tippy-results-gallery:proj_gallery_view",
      JSON.stringify({
        decisions: {},
        undoStack: [],
        edits: {
          enc_rec: {
            startMs: 1000,
            endMs: 6000,
            captionsEnabled: true,
            layout: "full",
            facecam: "",
          },
        },
        mode: "grid",
        queue: "recommended",
      }),
    );
    renderGallery();
    fireEvent.click(screen.getByTestId("gallery-play-enc_rec"));
    expect(screen.getByTestId("editor-vertical-preview").getAttribute("data-layout")).not.toBe(
      "full",
    );
    expect(screen.getByTestId("gallery-layout-enc_rec").textContent).toBe("Floating Webcam");
  });

  it("retries a missing covering preview window instead of stalling", async () => {
    vi.useFakeTimers();
    const project = galleryProject();
    project.media[0]!.probe = {
      durationMs: 3_600_000,
      width: 1920,
      height: 1080,
      frameRate: 60,
      videoCodec: "h264",
      audioCodec: "aac",
      sizeBytes: 9_000_000_000,
    };
    project.media[0]!.sourceBytes = 9_000_000_000;
    project.moments[0]!.startMs = 48_250;
    project.moments[0]!.endMs = 57_750;
    const onRequestPreviewWindow = vi.fn(async () => undefined);
    render(
      <ResultsGalleryView
        project={project}
        previewOrigin="http://127.0.0.1:9"
        dataDir={"C:\\data"}
        onRequestPreviewWindow={onRequestPreviewWindow}
        onExportAssembly={async () => project}
      />,
    );
    fireEvent.click(screen.getByTestId("gallery-play-enc_rec"));
    await vi.waitFor(() => {
      expect(onRequestPreviewWindow).toHaveBeenCalled();
    });
    const firstCalls = onRequestPreviewWindow.mock.calls.length;
    await vi.advanceTimersByTimeAsync(1200);
    await vi.waitFor(() => {
      expect(onRequestPreviewWindow.mock.calls.length).toBeGreaterThan(firstCalls);
    });
    vi.useRealTimers();
  });

  it("does not remount still capture when the parent re-renders", () => {
    const view = renderGallery();
    const load = HTMLMediaElement.prototype.load as unknown as {
      mock: { calls: unknown[] };
    };
    const firstLoads = load.mock.calls.length;
    expect(firstLoads).toBeGreaterThan(0);
    view.rerender(
      <ResultsGalleryView
        project={galleryProject()}
        previewOrigin="http://127.0.0.1:9"
        dataDir={"C:\\data"}
        onExportAssembly={async () => galleryProject()}
      />,
    );
    expect(load.mock.calls.length).toBe(firstLoads);
  });

  it("browses vertical and horizontal playable clips", () => {
    renderGallery();
    expect(screen.getByRole("heading", { name: "Highlights" })).toBeTruthy();
    fireEvent.click(screen.getByTestId("gallery-play-enc_rec"));
    expect(screen.getByTestId("editor-vertical-preview").getAttribute("data-layout")).toBe(
      "floating",
    );
    fireEvent.click(screen.getByTestId("gallery-browse-horizontal"));
    expect(screen.getByTestId("gallery-layout-enc_rec").textContent).toBe("Horizontal");
    fireEvent.click(screen.getByTestId("gallery-browse-vertical"));
    expect(screen.getByTestId("gallery-layout-enc_rec").textContent).toBe("Floating Webcam");
  });

  it("hides portrait layout controls in horizontal Quick Edit", () => {
    renderGallery();
    fireEvent.click(screen.getByTestId("gallery-edit-enc_rec"));
    fireEvent.click(
      within(screen.getByTestId("gallery-quick-edit")).getByRole("button", {
        name: "Horizontal",
      }),
    );
    expect(screen.queryByTestId("gallery-layout-floating-webcam")).toBeNull();
    expect(screen.getByTestId("gallery-quick-edit-stage").querySelector(".results-gallery-preview")).toBeTruthy();
  });

  it("keeps Horizontal Full as the explicit horizontal export choice", async () => {
    renderGallery();
    fireEvent.click(screen.getByTestId("gallery-browse-horizontal"));
    fireEvent.click(screen.getByTestId("gallery-export-enc_rec"));
    fireEvent.click(screen.getByTestId("gallery-export-confirm-go"));
    await waitFor(() => {
      expect(exportScannerEncounter).toHaveBeenCalledWith(
        expect.objectContaining({
          orientation: "horizontal",
          layout: "full",
        }),
      );
    });
  });
});
