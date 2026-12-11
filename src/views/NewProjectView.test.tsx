import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { NewProjectView } from "./NewProjectView";
import type { JobListItem, Project } from "../types";

function mediaOnlyProject(): Project {
  return {
    schemaVersion: 1,
    projectId: "proj_1",
    name: "2026-10-15 22-00-21",
    ownerId: "owner_1",
    createdAt: "2026-12-07T17:08:20.000Z",
    updatedAt: "2026-12-07T17:11:19.000Z",
    media: [
      {
        mediaId: "media_1",
        originalPath: "C:\\Downloads\\2026-10-15 22-00-21.mp4",
        fileName: "2026-10-15 22-00-21.mp4",
        proxyPath: null,
        audioPath: null,
        thumbnailPath: null,
        previewPath: null,
        waveform: [],
        probe: {
          durationMs: 1000,
          width: 1920,
          height: 1080,
          frameRate: 60,
          videoCodec: "h264",
          audioCodec: "aac",
          sizeBytes: 100,
        },
        importedAt: "2026-12-07T17:08:20.000Z",
        sourceBytes: 100,
        scenes: [],
        silences: [],
      },
    ],
    sequences: [],
    transcript: { mediaId: "", segments: [] },
    moments: [],
    jobs: [
      {
        jobId: "job_probe",
        projectId: "proj_1",
        type: "probe_media",
        agent: "media_analyst",
        state: "completed",
        progress: 1,
        dependencies: [],
        createdAt: "2026-12-07T17:08:20.000Z",
        startedAt: "2026-12-07T17:09:17.000Z",
        completedAt: "2026-12-07T17:09:18.000Z",
        error: null,
        mediaId: "media_1",
        message: "Done",
        subjectId: "",
        explanation: "",
      },
      {
        jobId: "job_thumb",
        projectId: "proj_1",
        type: "create_thumbnail",
        agent: "media_analyst",
        state: "completed",
        progress: 1,
        dependencies: ["job_probe"],
        createdAt: "2026-12-07T17:08:20.000Z",
        startedAt: "2026-12-07T17:11:18.000Z",
        completedAt: "2026-12-07T17:11:19.000Z",
        error: null,
        mediaId: "media_1",
        message: "Done",
        subjectId: "",
        explanation: "",
      },
    ],
    actions: [],
    exports: [],
    brandProfile: {},
    tippyContext: { privacyMode: "local_first", versions: [] },
  };
}

function pausedJobs(): JobListItem[] {
  return [
    {
      jobId: "job_probe",
      projectId: "proj_1",
      projectName: "2026-10-15 22-00-21",
      jobType: "probe_media",
      state: "paused",
      progress: 0,
      message: "",
      error: null,
    },
  ];
}

const noopAsync = async () => undefined;

describe("NewProjectView media-only completion", () => {
  it("shows accurate media-only copy and disables Review when no highlights", () => {
    render(
      <NewProjectView
        phase="complete"
        project={mediaOnlyProject()}
        jobs={[]}
        error={null}
        onImportPath={noopAsync}
        onBrowse={async () => null}
        onContinueBackground={() => undefined}
        onCancelActive={noopAsync}
        onPauseActive={noopAsync}
        onResumeActive={noopAsync}
        onRetryFailed={noopAsync}
        onOpenHighlights={() => undefined}
        onFindAiHighlights={noopAsync}
        onOpenProject={() => undefined}
        onOpenLibrary={() => undefined}
        onOpenApprovals={() => undefined}
        onConnectObs={() => undefined}
        onSelectProject={() => undefined}
      />,
    );
    expect(screen.getByRole("heading", { name: "Your recording is imported!" })).toBeTruthy();
    expect(
      screen.getByText(
        "Your recording is imported. Confirm playback on Home, then start AI analysis when you are ready.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Original recording preserved")).toBeTruthy();
    expect(screen.getByText("AI analysis not started")).toBeTruthy();
    expect(screen.getByTestId("media-only-ai-note")).toBeTruthy();
    expect((screen.getByTestId("review-my-highlights") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("find-ai-highlights")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open Project" })).toBeTruthy();
  });

  it("disables Resume immediately and shows loading feedback", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const onResumeActive = vi.fn(async () => {
      await gate;
    });
    const project = mediaOnlyProject();
    project.jobs = project.jobs.map((job) => ({ ...job, state: "paused" as const }));
    render(
      <NewProjectView
        phase="processing"
        project={project}
        jobs={pausedJobs()}
        error={null}
        onImportPath={noopAsync}
        onBrowse={async () => null}
        onContinueBackground={() => undefined}
        onCancelActive={noopAsync}
        onPauseActive={noopAsync}
        onResumeActive={onResumeActive}
        onRetryFailed={noopAsync}
        onOpenHighlights={() => undefined}
        onFindAiHighlights={noopAsync}
        onOpenProject={() => undefined}
        onOpenLibrary={() => undefined}
        onOpenApprovals={() => undefined}
        onConnectObs={() => undefined}
        onSelectProject={() => undefined}
      />,
    );
    const resume = screen.getByTestId("resume-active-job") as HTMLButtonElement;
    fireEvent.click(resume);
    fireEvent.click(resume);
    expect(resume.disabled).toBe(true);
    expect(screen.getByTestId("resume-loading")).toBeTruthy();
    expect(onResumeActive).toHaveBeenCalledTimes(1);
    release();
    await waitFor(() => expect(resume.disabled).toBe(false));
  });
});

describe("NewProjectView Explorer drop zone (ED-018)", () => {
  it("does not treat empty WebView2 DataTransfer paths as import failure", () => {
    const onImportPath = vi.fn(async () => undefined);
    render(
      <NewProjectView
        phase="setup"
        project={null}
        jobs={[]}
        error={null}
        onImportPath={onImportPath}
        onBrowse={async () => null}
        onContinueBackground={() => undefined}
        onCancelActive={noopAsync}
        onPauseActive={noopAsync}
        onResumeActive={noopAsync}
        onRetryFailed={noopAsync}
        onOpenHighlights={() => undefined}
        onFindAiHighlights={noopAsync}
        onOpenProject={() => undefined}
        onOpenLibrary={() => undefined}
        onOpenApprovals={() => undefined}
        onConnectObs={() => undefined}
        onSelectProject={() => undefined}
      />,
    );
    const zone = screen.getByTestId("new-project-drop");
    fireEvent.drop(zone, { dataTransfer: { files: [] } });
    expect(onImportPath).not.toHaveBeenCalled();
    expect(
      screen.queryByText("Drop a video file from Explorer, or choose Browse Files."),
    ).toBeNull();
  });
});
