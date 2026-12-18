import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => `asset://${path}`,
}));

vi.mock("../api", () => ({
  listLibrary: vi.fn(async () => ({ folders: [], items: [], memberships: [] })),
}));

import { listLibrary } from "../api";
import { CreateCard, HomeView } from "./HomeView";

describe("CreateCard", () => {
  afterEach(() => {
    cleanup();
  });

  it("reports an empty New Project click instead of dropping it", async () => {
    const onCreate = vi.fn(async () => undefined);
    render(<CreateCard onCreate={onCreate} />);
    fireEvent.click(screen.getByTestId("create-project"));
    expect(onCreate).toHaveBeenCalledWith("");
  });

  it("creates a project from the typed name", async () => {
    const onCreate = vi.fn(async () => undefined);
    render(<CreateCard onCreate={onCreate} />);
    fireEvent.change(screen.getByTestId("new-project-name"), {
      target: { value: "  Stream  " },
    });
    fireEvent.click(screen.getByTestId("create-project"));
    expect(onCreate).toHaveBeenCalledWith("Stream");
  });
});

describe("HomeView", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows add content and recent projects without technical panels", async () => {
    render(
      <HomeView
        projects={[
          {
            projectId: "p1",
            name: "Clip night",
            updatedAt: "2026-12-08T00:00:00.000Z",
            mediaCount: 1,
            error: null,
          },
        ]}
        jobs={[]}
        onOpen={vi.fn()}
        onOpenProjects={vi.fn()}
        onOpenHighlights={vi.fn()}
        onNewProject={vi.fn()}
        onImportVideo={vi.fn()}
        onViewProgress={vi.fn()}
      />,
    );
    expect(await screen.findByText("Clip night")).toBeTruthy();
    expect(screen.getByTestId("home-import-video")).toBeTruthy();
    expect(screen.queryByTestId("home-new-project")).toBeNull();
    expect(screen.getByRole("heading", { name: "Recent Projects" })).toBeTruthy();
    expect(screen.queryByTestId("home-protection")).toBeNull();
    expect(screen.queryByText("System Health")).toBeNull();
    expect(screen.queryByText("Connect OBS")).toBeNull();
    expect(screen.queryByText("Awaiting Review")).toBeNull();
  });

  it("shows an empty recent-projects state", async () => {
    render(
      <HomeView
        projects={[]}
        jobs={[]}
        onOpen={vi.fn()}
        onOpenProjects={vi.fn()}
        onOpenHighlights={vi.fn()}
        onNewProject={vi.fn()}
        onImportVideo={vi.fn()}
        onViewProgress={vi.fn()}
      />,
    );
    expect(await screen.findByTestId("home-empty-projects")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add content" })).toBeTruthy();
  });

  it("hides preview-open encounter projects and shows honest highlight counts", async () => {
    vi.mocked(listLibrary).mockResolvedValueOnce({
      folders: [],
      memberships: [],
      items: [
        {
          id: "encounter:a",
          kind: "encounter",
          title: "Clutch finish",
          sourcePath: "/tmp/longform.mp4",
          projectId: "p1",
          mediaId: "media_1",
          width: null,
          height: null,
          durationMs: 8000,
          favorite: false,
          trashedAt: null,
          createdAt: "2026-12-18T00:00:00.000Z",
          missing: false,
          thumbnailPath: "/tmp/frame.jpg",
          encounter: {
            id: "a",
            startSec: 10,
            endSec: 18,
            outcome: "recommended",
            reason: "fixture",
          },
        },
        {
          id: "encounter:b",
          kind: "encounter",
          title: "Maybe later",
          sourcePath: "/tmp/longform.mp4",
          projectId: "p1",
          mediaId: "media_1",
          width: null,
          height: null,
          durationMs: 8000,
          favorite: false,
          trashedAt: null,
          createdAt: "2026-12-18T00:00:00.000Z",
          missing: false,
          encounter: {
            id: "b",
            startSec: 40,
            endSec: 48,
            outcome: "needs-review",
            reason: "fixture",
          },
        },
      ],
    });
    render(
      <HomeView
        projects={[
          {
            projectId: "p1",
            name: "longform-30min",
            updatedAt: "2026-12-18T00:00:00.000Z",
            mediaCount: 1,
            error: null,
          },
          {
            projectId: "p2",
            name: "Encounter at 164.0s",
            updatedAt: "2026-12-18T01:00:00.000Z",
            mediaCount: 1,
            error: null,
          },
        ]}
        jobs={[]}
        onOpen={vi.fn()}
        onOpenProjects={vi.fn()}
        onOpenHighlights={vi.fn()}
        onNewProject={vi.fn()}
        onImportVideo={vi.fn()}
        onViewProgress={vi.fn()}
      />,
    );
    expect(await screen.findByText("longform-30min")).toBeTruthy();
    expect(screen.queryByText("Encounter at 164.0s")).toBeNull();
    expect(screen.getByTestId("home-recommended-count").textContent).toBe("1");
    expect(screen.getByTestId("home-review-count").textContent).toBe("1");
    expect(screen.getByTestId("home-recent-clips")).toBeTruthy();
    expect(document.querySelector(".home-project-thumb img")?.getAttribute("src")).toBe(
      "asset:///tmp/frame.jpg",
    );
  });

  it("shows a home error when the library cannot load", async () => {
    vi.mocked(listLibrary).mockRejectedValueOnce(new Error("Library unavailable"));
    render(
      <HomeView
        projects={[]}
        jobs={[]}
        onOpen={vi.fn()}
        onOpenProjects={vi.fn()}
        onOpenHighlights={vi.fn()}
        onNewProject={vi.fn()}
        onImportVideo={vi.fn()}
        onViewProgress={vi.fn()}
      />,
    );
    expect((await screen.findByTestId("home-error")).textContent).toContain(
      "Library unavailable",
    );
  });
});
