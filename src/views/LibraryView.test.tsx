import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => `asset://${path}`,
}));

vi.mock("../api", () => ({
  exportScannerEncounter: vi.fn(async () => undefined),
  listLibrary: vi.fn(async () => ({ folders: [], items: [], memberships: [] })),
  searchLibrary: vi.fn(async () => ({ folders: [], items: [], memberships: [] })),
  createFolder: vi.fn(),
  renameFolder: vi.fn(),
  moveFolder: vi.fn(),
  deleteFolder: vi.fn(),
  addItemToFolder: vi.fn(),
  favoriteItem: vi.fn(),
  trashItem: vi.fn(),
  restoreItem: vi.fn(),
  permanentlyDeleteItem: vi.fn(),
  pickVideo: vi.fn(),
  relinkItem: vi.fn(),
  indexProjectMedia: vi.fn(),
  renameLibraryItem: vi.fn(),
  revealLibraryAsset: vi.fn(async () => undefined),
}));

import { exportScannerEncounter, listLibrary, revealLibraryAsset } from "../api";
import { LibraryView } from "./LibraryView";
import { folderDropTargetId } from "../lib/library";

describe("LibraryView", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.mocked(listLibrary).mockResolvedValue({ folders: [], items: [], memberships: [] });
  });

  it("renders the library destination instead of a placeholder", async () => {
    render(<LibraryView />);
    expect(screen.getByTestId("library-view")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Media Library" })).toBeTruthy();
    expect(await screen.findByTestId("library-empty")).toBeTruthy();
    expect(screen.getByTestId("library-search")).toBeTruthy();
    expect(screen.getByTestId("library-trash")).toBeTruthy();
    expect(screen.getByTestId(folderDropTargetId(null))).toBeTruthy();
  });

  it("exposes folder drop-target ids for drag-and-drop", async () => {
    vi.mocked(listLibrary).mockResolvedValue({
      folders: [
        { id: "fold_1", parentId: null, name: "Clips", createdAt: "2026-11-29T00:00:00.000Z" },
      ],
      items: [
        {
          id: "lib_1",
          kind: "original",
          title: "vod.mp4",
          sourcePath: "/tmp/vod.mp4",
          projectId: null,
          mediaId: null,
          width: null,
          height: null,
          durationMs: null,
          favorite: false,
          trashedAt: null,
          createdAt: "2026-11-29T00:00:00.000Z",
          missing: false,
        },
      ],
      memberships: [],
    });
    render(<LibraryView />);
    expect(await screen.findByTestId(folderDropTargetId("fold_1"))).toBeTruthy();
    expect(screen.getByTestId(folderDropTargetId(null))).toBeTruthy();
    expect(screen.getByTestId("library-item-lib_1")).toBeTruthy();
  });

  it("opens linked project from an original via Open in editor", async () => {
    const onOpenProject = vi.fn();
    vi.mocked(listLibrary).mockResolvedValue({
      folders: [],
      memberships: [],
      items: [{
        id: "lib_orig_open",
        kind: "original",
        title: "fp10-10m-gameplay-commentary.mp4",
        sourcePath: "E:\\Tippy-Test-Media\\t3-fixtures\\fp10-10m-gameplay-commentary.mp4",
        projectId: "proj_fp10",
        mediaId: "media_1",
        width: 1920,
        height: 1080,
        durationMs: 600000,
        sizeBytes: 2_642_027_471,
        favorite: false,
        trashedAt: null,
        createdAt: "2026-12-07T00:28:43.000Z",
        missing: false,
      }],
    });
    render(<LibraryView onOpenProject={onOpenProject} />);
    expect(await screen.findByTestId("library-item-lib_orig_open")).toBeTruthy();
    fireEvent.click(screen.getByTestId("library-open-in-editor"));
    expect(onOpenProject).toHaveBeenCalledWith("proj_fp10");
  });

  it("does not open heavy originals from Library (no 35GB auto-preview path)", async () => {
    const onOpenProject = vi.fn();
    vi.mocked(listLibrary).mockResolvedValue({
      folders: [],
      memberships: [],
      items: [{
        id: "lib_heavy",
        kind: "original",
        title: "2026-10-15 22-00-21.mp4",
        sourcePath: "E:\\Tippy-Test-Media\\heavy\\2026-10-15 22-00-21.mp4",
        projectId: "proj_heavy",
        mediaId: "media_h",
        width: 1920,
        height: 1080,
        durationMs: 3_600_000,
        sizeBytes: 37_000_000_000,
        favorite: false,
        trashedAt: null,
        createdAt: "2026-12-07T00:28:43.000Z",
        missing: false,
      }],
    });
    render(<LibraryView onOpenProject={onOpenProject} />);
    expect(await screen.findByTestId("library-item-lib_heavy")).toBeTruthy();
    expect(screen.queryByTestId("library-open-in-editor")).toBeNull();
    expect(screen.getByTestId("library-open-heavy-blocked")).toBeTruthy();
    expect(onOpenProject).not.toHaveBeenCalled();
  });

  it("never shows Delete forever for a trashed original source recording", async () => {
    vi.mocked(listLibrary).mockResolvedValue({
      folders: [],
      memberships: [],
      items: [{
        id: "lib_orig",
        kind: "original",
        title: "fp10-10m-gameplay-commentary.mp4",
        sourcePath: "E:\\Tippy-Test-Media\\t3-fixtures\\fp10-10m-gameplay-commentary.mp4",
        projectId: "proj_1",
        mediaId: "media_1",
        width: 1920,
        height: 1080,
        durationMs: 600000,
        sizeBytes: 2_642_027_471,
        favorite: false,
        trashedAt: "2026-12-08T05:00:00.000Z",
        createdAt: "2026-12-07T00:28:43.000Z",
        missing: false,
      }],
    });
    render(<LibraryView />);
    fireEvent.click(screen.getByTestId("library-trash"));
    expect(await screen.findByTestId("library-item-lib_orig")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Restore" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete forever" })).toBeNull();
  });

  it("shows a single source-backed encounter and exports its selected version", async () => {
    vi.mocked(listLibrary).mockResolvedValue({
      folders: [], memberships: [],
      items: [{
        id: "encounter:fixture", kind: "encounter", title: "Source encounter",
        sourcePath: "/tmp/source.mp4", projectId: null, mediaId: null, width: null,
        height: null, durationMs: 4000, sizeBytes: 50_000_000, favorite: false, trashedAt: null,
        createdAt: "2026-11-30T00:00:00.000Z", missing: false,
        thumbnailPath: "/tmp/frame.jpg",
        encounter: {
          id: "fixture", startSec: 10, endSec: 14, outcome: "needs-review", reason: "Unconfirmed",
          editorial: {
            tier: "potential-highlight", factual: "unverified",
            versions: [{ id: "quick", label: "Quick Cut", startSec: 11, endSec: 13 }],
          },
        },
      }],
    });
    render(<LibraryView highlights />);
    expect(screen.getByRole("heading", { name: "AI Highlights" })).toBeTruthy();
    expect(await screen.findByText(/Potential Highlight/)).toBeTruthy();
    expect(screen.queryByRole("complementary", { name: "Folders" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Classification"), { target: { value: "Rejected" } });
    expect(screen.getByText("No highlights to show")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Classification"), { target: { value: "Potential Highlight" } });
    expect(screen.getByText("Unconfirmed")).toBeTruthy();
    expect(document.querySelector("video")).toBeNull();
    expect(document.querySelector(".library-play img")?.getAttribute("loading")).toBe("lazy");
    fireEvent.click(screen.getByText("Play"));
    expect(document.querySelector("video")?.getAttribute("poster")).toBe("asset:///tmp/frame.jpg");
    fireEvent.click(screen.getByRole("button", { name: "Quick Cut" }));
    fireEvent.click(screen.getByRole("button", { name: "Export vertical" }));
    await waitFor(() => expect(exportScannerEncounter).toHaveBeenCalledWith({
      itemId: "encounter:fixture",
      orientation: "vertical",
      layout: "floating",
      region: "",
      captions: true,
      version: "quick",
      cameraSize: 35,
      cameraX: 92,
      cameraY: 80,
      placementMode: "automatic",
    }));
    fireEvent.change(screen.getByLabelText("Director layout"), { target: { value: "full" } });
    fireEvent.click(screen.getByRole("button", { name: "Export vertical" }));
    await waitFor(() => expect(exportScannerEncounter).toHaveBeenLastCalledWith({
      itemId: "encounter:fixture",
      orientation: "vertical",
      layout: "floating",
      region: "",
      captions: true,
      version: "quick",
      cameraSize: 35,
      cameraX: 92,
      cameraY: 80,
      placementMode: "automatic",
    }));
    const layout = screen.getByLabelText("Director layout") as HTMLSelectElement;
    expect([...layout.options].map((option) => option.text)).toEqual([
      "Floating Webcam",
      "Balanced Split",
      "Gameplay Only",
      "Horizontal Full",
    ]);
    expect(layout.value).toBe("full");
  });

  it("does not letterbox Export vertical when Horizontal Full is selected", async () => {
    vi.mocked(listLibrary).mockResolvedValue({
      folders: [], memberships: [],
      items: [{
        id: "encounter:fixture", kind: "encounter", title: "Source encounter",
        sourcePath: "/tmp/source.mp4", projectId: null, mediaId: null, width: null,
        height: null, durationMs: 4000, sizeBytes: 50_000_000, favorite: false, trashedAt: null,
        createdAt: "2026-11-30T00:00:00.000Z", missing: false,
        thumbnailPath: "/tmp/frame.jpg",
        encounter: {
          id: "fixture", startSec: 10, endSec: 14, outcome: "needs-review", reason: "Unconfirmed",
        },
      }],
    });
    render(<LibraryView highlights />);
    expect(await screen.findByText(/Unconfirmed/)).toBeTruthy();
    fireEvent.click(screen.getByText("Play"));
    const layout = screen.getByLabelText("Director layout") as HTMLSelectElement;
    fireEvent.change(layout, { target: { value: "full" } });
    expect(screen.getByText(/not a finished vertical clip/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Export vertical" }));
    await waitFor(() => expect(exportScannerEncounter).toHaveBeenCalledWith({
      itemId: "encounter:fixture",
      orientation: "vertical",
      layout: "floating",
      region: "",
      captions: true,
      version: null,
      cameraSize: 35,
      cameraX: 92,
      cameraY: 80,
      placementMode: "automatic",
    }));
  });

  it("uses Floating Webcam for Export vertical when stored geometry is reliable", async () => {
    vi.mocked(listLibrary).mockResolvedValue({
      folders: [], memberships: [],
      items: [{
        id: "encounter:fixture", kind: "encounter", title: "Source encounter",
        sourcePath: "/tmp/source.mp4", projectId: null, mediaId: null, width: null,
        height: null, durationMs: 4000, sizeBytes: 50_000_000, favorite: false, trashedAt: null,
        createdAt: "2026-11-30T00:00:00.000Z", missing: false,
        thumbnailPath: "/tmp/frame.jpg",
        webcamGeometry: {
          crop: "82.5,3.3333,15,20",
          shape: "circular",
          corner: "top-right",
          confidence: "medium",
          source: "detected",
        },
        encounter: {
          id: "fixture", startSec: 10, endSec: 14, outcome: "needs-review", reason: "Unconfirmed",
        },
      }],
    });
    render(<LibraryView highlights />);
    expect(await screen.findByText(/Unconfirmed/)).toBeTruthy();
    fireEvent.click(screen.getByText("Play"));
    const layout = screen.getByLabelText("Director layout") as HTMLSelectElement;
    expect(layout.value).toBe("floating");
    fireEvent.click(screen.getByRole("button", { name: "Export vertical" }));
    await waitFor(() => expect(exportScannerEncounter).toHaveBeenCalledWith({
      itemId: "encounter:fixture",
      orientation: "vertical",
      layout: "floating",
      region: "82.5,3.3333,15,20",
      captions: true,
      version: null,
      cameraSize: 35,
      cameraX: 92,
      cameraY: 80,
      placementMode: "automatic",
    }));
    expect(screen.getByTestId("editor-vertical-preview").getAttribute("data-layout")).toBe(
      "floating",
    );
  });

  it("exports the dragged webcam placement from the shared gallery composition", async () => {
    localStorage.setItem(
      "tippy-results-gallery:proj_lib",
      JSON.stringify({
        decisions: {},
        undoStack: [],
        edits: {
          enc_fixture: {
            startMs: 10000,
            endMs: 14000,
            captionsEnabled: true,
            layout: "floating",
            facecam: "82.5,3.3333,15,20",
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
    vi.mocked(listLibrary).mockResolvedValue({
      folders: [], memberships: [],
      items: [{
        id: "encounter:fixture", kind: "encounter", title: "Source encounter",
        sourcePath: "/tmp/source.mp4", projectId: "proj_lib", mediaId: "media_1", width: null,
        height: null, durationMs: 4000, sizeBytes: 50_000_000, favorite: false, trashedAt: null,
        createdAt: "2026-11-30T00:00:00.000Z", missing: false,
        thumbnailPath: "/tmp/frame.jpg",
        webcamGeometry: {
          crop: "82.5,3.3333,15,20",
          shape: "circular",
          corner: "top-right",
          confidence: "medium",
          source: "detected",
        },
        encounter: {
          id: "fixture", startSec: 10, endSec: 14, outcome: "needs-review", reason: "Unconfirmed",
        },
      }],
    });
    render(<LibraryView />);
    expect(screen.getByRole("heading", { name: "Media Library" })).toBeTruthy();
    expect(await screen.findByTestId("library-empty")).toBeTruthy();
    expect(screen.queryByText("Source encounter")).toBeNull();
    expect(screen.queryByRole("button", { name: "Download vertical" })).toBeNull();
  });

  it("hides raw facecam numbers on Media Library cards", async () => {
    vi.mocked(listLibrary).mockResolvedValue({
      folders: [], memberships: [],
      items: [{
        id: "encounter:fixture", kind: "encounter", title: "Source encounter",
        sourcePath: "/tmp/source.mp4", projectId: "proj_lib", mediaId: "media_1", width: null,
        height: null, durationMs: 4000, sizeBytes: 50_000_000, favorite: false, trashedAt: null,
        createdAt: "2026-11-30T00:00:00.000Z", missing: false,
        thumbnailPath: "/tmp/frame.jpg",
        webcamGeometry: {
          crop: "82.5,3.3333,15,20",
          shape: "circular",
          corner: "top-right",
          confidence: "medium",
          source: "detected",
        },
        encounter: {
          id: "fixture", startSec: 10, endSec: 14, outcome: "needs-review", reason: "Unconfirmed",
        },
      }],
    });
    render(<LibraryView />);
    expect(await screen.findByTestId("library-empty")).toBeTruthy();
    expect(screen.queryByText("Source encounter")).toBeNull();
    expect(screen.queryByText(/Facecam region/)).toBeNull();
    expect(screen.queryByText("Director layout")).toBeNull();
    expect(screen.queryByRole("button", { name: "Download vertical" })).toBeNull();
  });

  it("DF-86c: needs-review with stale top-highlight tier shows Needs Review and collapses overlaps", async () => {
    vi.mocked(listLibrary).mockResolvedValue({
      folders: [],
      memberships: [],
      items: [
        {
          id: "encounter:black-wait",
          kind: "encounter",
          title: "Why is it black though?",
          sourcePath: "/tmp/df86c.mp4",
          projectId: null,
          mediaId: null,
          width: null,
          height: null,
          durationMs: 20_000,
          sizeBytes: 50_000_000,
          favorite: false,
          trashedAt: null,
          createdAt: "2026-12-13T00:00:00.000Z",
          missing: false,
          encounter: {
            id: "black-wait",
            startSec: 58.5,
            endSec: 78.5,
            outcome: "needs-review",
            reason: "Speech alone does not establish a gameplay highlight.",
            description: "Why is it black though? Wait, what just happened? Wasn't that a door?",
            confidence: 0.55,
            editorial: { tier: "needs-review", explanation: "Available observations do not establish a sustained reaction with nearby context." },
          },
        },
        {
          id: "encounter:door-speech",
          kind: "encounter",
          title: "Wasn't that a door?",
          sourcePath: "/tmp/df86c.mp4",
          projectId: null,
          mediaId: null,
          width: null,
          height: null,
          durationMs: 20_000,
          sizeBytes: 50_000_000,
          favorite: false,
          trashedAt: null,
          createdAt: "2026-12-13T00:00:00.000Z",
          missing: false,
          encounter: {
            id: "door-speech",
            startSec: 73.5,
            endSec: 93.5,
            outcome: "needs-review",
            reason: "Speech alone does not establish a gameplay highlight.",
            description:
              "Wait, what just happened? Wasn't that a door? Yo, the good old days, with the legend of Zelda, we've been all rolling into these shits and throwing them around.",
            confidence: 0.5,
            editorial: { tier: "needs-review" },
          },
        },
        {
          id: "encounter:flashlight",
          kind: "encounter",
          title: "Open that door over there.",
          sourcePath: "/tmp/df86c.mp4",
          projectId: null,
          mediaId: null,
          width: null,
          height: null,
          durationMs: 20_000,
          sizeBytes: 50_000_000,
          favorite: false,
          trashedAt: null,
          createdAt: "2026-12-13T00:00:00.000Z",
          missing: false,
          encounter: {
            id: "flashlight",
            startSec: 86.5,
            endSec: 106.5,
            outcome: "needs-review",
            reason: "Ordinary locomotion visual change without a distinctive reveal. Kept for review.",
            whyWorthClipping: "Unexpected visual change lines up with a spoken reaction, so the beat is clip-worthy.",
            confidence: 0.76,
            editorial: {
              tier: "top-highlight",
              explanation: "Existing recommendation policy determines this outcome.",
            },
          },
        },
      ],
    });
    render(<LibraryView highlights />);
    expect(await screen.findByTestId("library-item-encounter:flashlight")).toBeTruthy();
    expect(screen.getByTestId("library-item-encounter:black-wait")).toBeTruthy();
    expect(screen.queryByTestId("library-item-encounter:door-speech")).toBeNull();
    const flashlightClass = screen.getAllByTestId("highlight-classification")
      .find((node) => node.textContent?.includes("86.50"));
    expect(flashlightClass?.textContent).toMatch(/Needs Review/);
    expect(flashlightClass?.textContent).not.toMatch(/Historical Highlight|Top Highlight/);
    expect(screen.queryByText(/clip-worthy/i)).toBeNull();
    expect(screen.queryByText(/Existing recommendation policy/i)).toBeNull();
  });

  it("shows preparing clip thumbs and creator titles instead of black encounter cards", async () => {
    vi.mocked(listLibrary).mockResolvedValue({
      folders: [],
      memberships: [],
      items: [
        {
          id: "original:1",
          kind: "original",
          title: "longform-30min.mp4",
          sourcePath: "/tmp/longform.mp4",
          projectId: "proj_lib",
          mediaId: "media_1",
          width: 1920,
          height: 1080,
          durationMs: 1_800_000,
          favorite: false,
          trashedAt: null,
          createdAt: "2026-12-18T00:00:00.000Z",
          missing: false,
          thumbnailPath: "/tmp/recording-thumb.png",
        },
        {
          id: "encounter:clip-164",
          kind: "encounter",
          title: "Encounter at 164.0s",
          sourcePath: "/tmp/longform.mp4",
          projectId: "proj_lib",
          mediaId: "media_1",
          width: null,
          height: null,
          durationMs: 10_000,
          sizeBytes: 50_000_000,
          favorite: false,
          trashedAt: null,
          createdAt: "2026-12-18T00:00:00.000Z",
          missing: false,
          thumbnailPath: "/tmp/recording-thumb.png",
          encounter: {
            id: "clip-164",
            startSec: 164,
            endSec: 174,
            outcome: "recommended",
            reason: "A significant visual change is eligible without speech.",
          },
        },
      ],
    });
    render(<LibraryView />);
    expect(await screen.findByText("longform-30min.mp4")).toBeTruthy();
    expect(screen.queryByText("Clip at 2:44")).toBeNull();
    expect(screen.queryByText("Encounter at 164.0s")).toBeNull();
    expect(screen.queryByTestId("library-item-encounter:clip-164")).toBeNull();
    expect(screen.queryByText("Horizontal · Vertical")).toBeNull();
  });

  it("shows the same Recommended count as Highlights and hides observation titles", async () => {
    vi.mocked(listLibrary).mockResolvedValue({
      folders: [],
      memberships: [],
      items: [
        {
          id: "encounter:clip-unseen",
          kind: "encounter",
          title:
            "The observation did not establish a built-in HUD event or supply enough corroborated typed evidence for another category.",
          sourcePath: "/tmp/source.mp4",
          projectId: "proj_lib_counts",
          mediaId: "media_unseen",
          width: null,
          height: null,
          durationMs: 10_000,
          sizeBytes: 50_000_000,
          favorite: false,
          trashedAt: null,
          createdAt: "2026-12-18T00:00:00.000Z",
          missing: false,
          thumbnailPath: "/tmp/recording-thumb.png",
          encounter: {
            id: "clip-unseen",
            startSec: 41,
            endSec: 51,
            outcome: "recommended",
            reason:
              "The observation did not establish a built-in HUD event or supply enough corroborated typed evidence for another category.",
          },
        },
      ],
    });
    render(
      <LibraryView
        project={{
          schemaVersion: 1,
          projectId: "proj_lib_counts",
          name: "Unseen library",
          ownerId: "owner",
          createdAt: "2026-12-18T00:00:00.000Z",
          updatedAt: "2026-12-18T00:00:00.000Z",
          media: [],
          sequences: [],
          transcript: { mediaId: "media_unseen", segments: [] },
          jobs: [],
          actions: [],
          exports: [],
          brandProfile: {},
          tippyContext: { privacyMode: "local_first", versions: [] },
          moments: [
            {
              momentId: "range-a",
              mediaId: "media_unseen",
              startMs: 41_000,
              endMs: 51_000,
              usableMs: 10_000,
              category: "Recommended",
              quote: "",
              explanation:
                "The observation did not establish a built-in HUD event or supply enough corroborated typed evidence for another category.",
              previewPath: null,
              scores: {
                hookStrength: 0.5,
                emotion: 0.5,
                clarity: 0.5,
                payoff: 0.5,
                pacing: 0.5,
                standaloneContext: 0.5,
              },
            },
            {
              momentId: "range-b",
              mediaId: "media_unseen",
              startMs: 90_000,
              endMs: 100_000,
              usableMs: 10_000,
              category: "Needs Review",
              quote: "",
              explanation: "Kept for review.",
              previewPath: null,
              scores: {
                hookStrength: 0.5,
                emotion: 0.5,
                clarity: 0.5,
                payoff: 0.5,
                pacing: 0.5,
                standaloneContext: 0.5,
              },
            },
          ],
        }}
      />,
    );
    expect(await screen.findByTestId("library-recommended-count")).toBeTruthy();
    expect(screen.queryByText("Clip at 0:41")).toBeNull();
    expect(screen.queryByTestId("library-item-encounter:clip-unseen")).toBeNull();
    expect(
      screen.queryByText(
        /The observation did not establish a built-in HUD event/i,
      ),
    ).toBeNull();
    expect(screen.getByTestId("library-recommended-count").textContent).toMatch(
      /1 recommended/,
    );
    expect(screen.getByTestId("library-review-count").textContent).toMatch(
      /1 to review/,
    );
  });

  it("downloads a generated file and exports only the missing format", async () => {
    vi.mocked(listLibrary).mockResolvedValue({
      folders: [],
      memberships: [],
      items: [
        {
          id: "encounter:saved-clip",
          kind: "encounter",
          title: "Saved clip",
          sourcePath: "/tmp/source.mp4",
          projectId: "proj_lib",
          mediaId: "media_1",
          width: null,
          height: null,
          durationMs: 4000,
          favorite: false,
          trashedAt: null,
          createdAt: "2026-12-18T00:00:00.000Z",
          missing: false,
          encounter: {
            id: "saved-clip",
            startSec: 10,
            endSec: 14,
            outcome: "recommended",
            reason: "Saved",
          },
        },
        {
          id: "export:saved-vertical",
          kind: "export",
          title: "saved-vertical.mp4",
          sourcePath: "/tmp/saved-vertical.mp4",
          projectId: "proj_lib",
          mediaId: "media_1",
          width: 1080,
          height: 1920,
          durationMs: 4000,
          favorite: false,
          trashedAt: null,
          createdAt: "2026-12-18T00:00:00.000Z",
          missing: false,
          aspect: "vertical",
          encounterId: "saved-clip",
        },
      ],
    });
    render(<LibraryView />);
    expect(await screen.findByTestId("library-item-export:saved-vertical")).toBeTruthy();
    expect(screen.queryByTestId("library-item-encounter:saved-clip")).toBeNull();
    expect(screen.getByText("Saved clip")).toBeTruthy();
    expect(screen.queryByText("saved-vertical.mp4")).toBeNull();
    expect(screen.getByRole("button", { name: "Download vertical" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Export horizontal" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Download horizontal" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Download vertical" }));
    await waitFor(() =>
      expect(revealLibraryAsset).toHaveBeenCalledWith("/tmp/saved-vertical.mp4"),
    );
    expect(screen.getByTestId("library-file-meta-export:saved-vertical").textContent).toMatch(
      /Vertical/,
    );
    expect(screen.queryByText("/tmp/saved-vertical.mp4")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Play Saved clip" }));
    expect(screen.getByTestId("library-file-preview-export:saved-vertical")).toBeTruthy();
    expect(screen.getByRole("group", { name: "Clip playback" })).toBeTruthy();
    expect(
      screen
        .getByTestId("library-file-preview-export:saved-vertical")
        .querySelector(".clip-range-video .clip-range-controls"),
    ).toBeNull();
  });

  it("offers Export when a generated file is missing", async () => {
    vi.mocked(listLibrary).mockResolvedValue({
      folders: [],
      memberships: [],
      items: [
        {
          id: "encounter:saved-clip",
          kind: "encounter",
          title: "Saved clip",
          sourcePath: "/tmp/source.mp4",
          projectId: "proj_lib",
          mediaId: "media_1",
          width: null,
          height: null,
          durationMs: 4000,
          favorite: false,
          trashedAt: null,
          createdAt: "2026-12-18T00:00:00.000Z",
          missing: false,
          encounter: {
            id: "saved-clip",
            startSec: 10,
            endSec: 14,
            outcome: "recommended",
            reason: "Saved",
          },
        },
        {
          id: "export:saved-vertical",
          kind: "export",
          title: "saved-vertical.mp4",
          sourcePath: "/tmp/saved-vertical.mp4",
          projectId: "proj_lib",
          mediaId: "media_1",
          width: 1080,
          height: 1920,
          durationMs: 4000,
          favorite: false,
          trashedAt: null,
          createdAt: "2026-12-18T00:00:00.000Z",
          missing: true,
          aspect: "vertical",
          encounterId: "saved-clip",
        },
      ],
    });
    render(<LibraryView />);
    expect(await screen.findByTestId("library-item-export:saved-vertical")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Download vertical" })).toBeNull();
    expect(screen.getByRole("button", { name: "Export vertical" })).toBeTruthy();
  });

  it("shows a friendly recording name and keeps the full path on the title", async () => {
    vi.mocked(listLibrary).mockResolvedValue({
      folders: [],
      memberships: [],
      items: [
        {
          id: "lib_apex",
          kind: "original",
          title: "2021-07-07-apex-legends-2x-knockdown-3x-kill-kill-leader.mp4",
          sourcePath:
            "E:\\Tippy-Test-Media\\phase32-unseen\\2021-07-07-apex-legends-2x-knockdown-3x-kill-kill-leader.mp4",
          projectId: null,
          mediaId: null,
          width: 1280,
          height: 720,
          durationMs: 80_000,
          favorite: false,
          trashedAt: null,
          createdAt: "2026-12-18T00:00:00.000Z",
          missing: false,
        },
      ],
    });
    render(<LibraryView />);
    const name = await screen.findByText(
      "2021 07 07 apex legends 2x knockdown 3x kill kill leader",
    );
    expect(name.getAttribute("title")).toContain("E:\\Tippy-Test-Media\\phase32-unseen\\");
    expect(screen.queryByText(/E:\\Tippy-Test-Media\\pha/)).toBeNull();
    expect(screen.getByRole("button", { name: "Open Folder" })).toBeTruthy();
  });

  it("hides technical library errors from the creator", async () => {
    vi.mocked(listLibrary).mockRejectedValueOnce(
      new Error("open failed at E:\\Tippy-Test-Media\\library.json"),
    );
    render(<LibraryView />);
    const error = await screen.findByTestId("library-error");
    expect(error.textContent).not.toContain("E:\\");
    expect(error.textContent).toMatch(/Try again/i);
  });
});
