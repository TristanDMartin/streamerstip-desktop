import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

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
