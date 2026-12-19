import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => `asset://${path}`,
}));

vi.mock("../api", () => ({
  listLibrary: vi.fn(async () => ({ folders: [], items: [], memberships: [] })),
}));

import { listLibrary } from "../api";
import type { JobListItem } from "../types";
import { CreateCard, HomeView } from "./HomeView";

function job(partial: Partial<JobListItem>): JobListItem {
  return {
    jobId: "job_1",
    projectId: "p1",
    projectName: "Clip night",
    jobType: "canonical_vod_job",
    state: "running",
    progress: 0.4,
    message: "",
    error: null,
    ...partial,
  };
}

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

  it("matches Highlights counts and keeps recent clips out of empty placeholders", async () => {
    vi.mocked(listLibrary).mockResolvedValueOnce({
      folders: [],
      memberships: [],
      items: [
        {
          id: "encounter:a",
          kind: "encounter",
          title: "Encounter at 164.0s",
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
            id: "a",
            startSec: 164,
            endSec: 174,
            outcome: "recommended",
            reason: "A significant visual change is eligible without speech.",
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
        ]}
        jobs={[]}
        project={{
          schemaVersion: 1,
          projectId: "p1",
          name: "longform-30min",
          ownerId: "owner",
          createdAt: "2026-12-18T00:00:00.000Z",
          updatedAt: "2026-12-18T00:00:00.000Z",
          media: [],
          sequences: [],
          transcript: { mediaId: "media_1", segments: [] },
          moments: [
            {
              momentId: "enc_a",
              mediaId: "media_1",
              startMs: 164000,
              endMs: 174000,
              usableMs: 10000,
              category: "Recommended",
              quote: "A significant visual change is eligible without speech.",
              explanation: "A significant visual change is eligible without speech.",
              previewPath: null,
              scores: {
                hookStrength: 0.8,
                emotion: 0.7,
                clarity: 0.8,
                payoff: 0.8,
                pacing: 0.5,
                standaloneContext: 0.7,
              },
            },
            {
              momentId: "enc_b",
              mediaId: "media_1",
              startMs: 200000,
              endMs: 210000,
              usableMs: 10000,
              category: "Needs Review",
              quote: "Maybe later",
              explanation: "Maybe later",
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
          jobs: [],
          actions: [],
          exports: [],
          brandProfile: {},
          tippyContext: { privacyMode: "local_first", versions: [] },
        }}
        onOpen={vi.fn()}
        onOpenProjects={vi.fn()}
        onOpenHighlights={vi.fn()}
        onNewProject={vi.fn()}
        onImportVideo={vi.fn()}
        onViewProgress={vi.fn()}
      />,
    );
    expect(await screen.findByTestId("home-recommended-count")).toHaveProperty(
      "textContent",
      "1",
    );
    expect(screen.getByTestId("home-review-count").textContent).toBe("1");
    expect(screen.getByText("Clip at 2:44")).toBeTruthy();
    expect(screen.queryByText("Encounter at 164.0s")).toBeNull();
    expect(screen.queryByText("Maybe later")).toBeNull();
    expect(screen.getByTestId("home-clip-thumb-enc_a").textContent).toMatch(
      /Preparing preview/i,
    );
  });

  it("hides technical library errors on Home", async () => {
    vi.mocked(listLibrary).mockRejectedValueOnce(
      new Error("open failed at E:\\Tippy-Test-Media\\library.json"),
    );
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
    const error = await screen.findByTestId("home-error");
    expect(error.textContent).not.toContain("E:\\");
    expect(error.textContent).toMatch(/Try again/i);
  });

  it("labels a failed project as failed and recoverable", async () => {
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
        jobs={[
          job({ state: "completed", progress: 1, jobType: "probe_media" }),
          job({
            jobId: "job_2",
            state: "failed",
            progress: 0,
            error: "Engine pin mismatch",
          }),
        ]}
        onOpen={vi.fn()}
        onOpenProjects={vi.fn()}
        onOpenHighlights={vi.fn()}
        onNewProject={vi.fn()}
        onImportVideo={vi.fn()}
        onViewProgress={vi.fn()}
      />,
    );
    expect(await screen.findByText("Clip night")).toBeTruthy();
    expect(screen.getByText(/Failed and recoverable/)).toBeTruthy();
    expect(screen.queryByText(/Ready to review/)).toBeNull();
    expect(screen.queryByText(/· Ready$/)).toBeNull();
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
