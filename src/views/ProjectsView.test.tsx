import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ProjectsView } from "./ProjectsView";
import type { JobListItem, ProjectCard } from "../types";

const project: ProjectCard = {
  projectId: "p1",
  name: "Clip night",
  updatedAt: "2026-12-08T00:00:00.000Z",
  mediaCount: 1,
  error: null,
};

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

describe("ProjectsView", () => {
  afterEach(() => {
    cleanup();
  });

  it("reuses New Project instead of an oversized name form", () => {
    const onNewProject = vi.fn();
    render(
      <ProjectsView
        projects={[project]}
        jobs={[]}
        onNewProject={onNewProject}
        onOpen={vi.fn()}
        onViewProgress={vi.fn()}
        onResume={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("new-project-name")).toBeNull();
    expect(screen.queryByTestId("create-project")).toBeNull();
    fireEvent.click(screen.getByTestId("projects-new-project"));
    expect(onNewProject).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Clip night")).toBeTruthy();
  });

  it("shows background progress and lets the creator leave while work continues", () => {
    const onViewProgress = vi.fn();
    render(
      <ProjectsView
        projects={[project]}
        jobs={[job({ state: "running", progress: 0.42 })]}
        onNewProject={vi.fn()}
        onOpen={vi.fn()}
        onViewProgress={onViewProgress}
        onResume={vi.fn()}
      />,
    );
    expect(screen.getByTestId("projects-board").textContent).toMatch(
      /leave this page/i,
    );
    expect(screen.getByTestId("projects-progress-p1")).toBeTruthy();
    fireEvent.click(screen.getByTestId("projects-progress-open-p1"));
    expect(onViewProgress).toHaveBeenCalledWith("p1");
  });

  it("resumes paused work and opens highlights when completed", () => {
    const onResume = vi.fn();
    const onOpen = vi.fn();
    const { rerender } = render(
      <ProjectsView
        projects={[project]}
        jobs={[job({ state: "paused", progress: 0.2 })]}
        onNewProject={vi.fn()}
        onOpen={onOpen}
        onViewProgress={vi.fn()}
        onResume={onResume}
      />,
    );
    fireEvent.click(screen.getByTestId("projects-resume-p1"));
    expect(onResume).toHaveBeenCalledWith("p1");
    rerender(
      <ProjectsView
        projects={[project]}
        jobs={[job({ state: "completed", progress: 1 })]}
        onNewProject={vi.fn()}
        onOpen={onOpen}
        onViewProgress={vi.fn()}
        onResume={onResume}
      />,
    );
    expect(screen.getByTestId("projects-status-p1").textContent).toContain("Ready to review");
    fireEvent.click(screen.getByTestId("projects-open-p1"));
    expect(onOpen).toHaveBeenCalledWith("p1");
  });

  it("shows empty and error states", () => {
    const { rerender } = render(
      <ProjectsView
        projects={[]}
        jobs={[]}
        onNewProject={vi.fn()}
        onOpen={vi.fn()}
        onViewProgress={vi.fn()}
        onResume={vi.fn()}
      />,
    );
    expect(screen.getByTestId("projects-empty")).toBeTruthy();
    rerender(
      <ProjectsView
        projects={[project]}
        jobs={[]}
        error="Could not load projects"
        onNewProject={vi.fn()}
        onOpen={vi.fn()}
        onViewProgress={vi.fn()}
        onResume={vi.fn()}
      />,
    );
    expect(screen.getByTestId("projects-error").textContent).toContain(
      "Could not load projects",
    );
  });

  it("hides duplicate encounter preview projects", () => {
    render(
      <ProjectsView
        projects={[
          project,
          {
            projectId: "enc",
            name: "Encounter at 164.0s",
            updatedAt: "2026-12-08T00:00:00.000Z",
            mediaCount: 1,
            error: null,
          },
        ]}
        jobs={[]}
        onNewProject={vi.fn()}
        onOpen={vi.fn()}
        onViewProgress={vi.fn()}
        onResume={vi.fn()}
      />,
    );
    expect(screen.getByText("Clip night")).toBeTruthy();
    expect(screen.queryByText("Encounter at 164.0s")).toBeNull();
  });
});
