import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ProjectsView } from "./ProjectsView";

describe("ProjectsView", () => {
  afterEach(() => {
    cleanup();
  });

  it("reuses New Project instead of an oversized name form", () => {
    const onNewProject = vi.fn();
    render(
      <ProjectsView
        projects={[{ projectId: "p1", name: "Clip night", updatedAt: "2026-12-08T00:00:00.000Z", mediaCount: 1, error: null }]}
        onNewProject={onNewProject}
        onOpen={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("new-project-name")).toBeNull();
    expect(screen.queryByTestId("create-project")).toBeNull();
    fireEvent.click(screen.getByTestId("projects-new-project"));
    expect(onNewProject).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Clip night")).toBeTruthy();
  });
});
