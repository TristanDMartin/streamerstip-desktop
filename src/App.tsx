import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  cancelJob,
  pauseJob,
  resumeJob,
  retryJob,
  createProject,
  acceptShortChanges,
  createShort,
  exportShort,
  editTimeline,
  exportVideo,
  exportAssembly,
  getAppMeta,
  importVideo,
  listWorkspace,
  onTippyEvent,
  openProject,
  projectFromHighlight,
  pickVideo,
  submitTippy,
  undoShortChange,
} from "./api";
import { isVideoFile } from "./lib/library";
import { JobBar } from "./components/JobBar";
import {
  IconAnalytics,
  IconBrand,
  IconCapture,
  IconHome,
  IconLibrary,
  IconPlanner,
  IconPlus,
  IconProjects,
  IconReview,
  IconSettings,
  IconUser,
} from "./components/Icons";
import { TIPPY_NOT_CONNECTED } from "./components/TippyRail";
import type { AppMeta, JobListItem, Project, ProjectCard, TimelineEdit } from "./types";
import type { LibraryNavFilter, PlaceholderDestinationId } from "./lib/nav";
import { SHELL_NAV } from "./lib/nav";
import type { LibraryFilter } from "./lib/library";
import { CaptureView } from "./views/CaptureView";
import { EditClipView } from "./views/EditClipView";
import { EmptyDestinationView } from "./views/EmptyDestinationView";
import { HomeView } from "./views/HomeView";
import { ApprovalsView } from "./views/ApprovalsView";
import { LibraryView } from "./views/LibraryView";
import { OnboardingOverlay } from "./views/OnboardingOverlay";
import { PlannerView } from "./views/PlannerView";
import { ProjectView } from "./views/ProjectView";
import { ProjectsView } from "./views/ProjectsView";
import { SettingsView } from "./views/SettingsView";
import { interpretAskTippyCommand, messageForAskTippyCommand } from "./lib/askTippyCommands";

const ONBOARDING_KEY = "tippy-onboarding-done";

type Route =
  | { name: "home" }
  | { name: "projects" }
  | { name: "project"; projectId: string }
  | { name: "capture" }
  | { name: "highlights" }
  | { name: "review" }
  | { name: "planner" }
  | { name: "edit-clip" }
  | { name: "settings" }
  | { name: "library"; filter: LibraryFilter }
  | { name: "placeholder"; id: PlaceholderDestinationId };

function libraryFilterFromNav(filter: LibraryNavFilter): LibraryFilter {
  if (filter === "folders") {
    return "all";
  }
  return filter;
}

const NAV_ICONS = {
  overview: IconHome,
  projects: IconProjects,
  capture: IconCapture,
  create: IconPlus,
  library: IconLibrary,
  "all-videos": IconLibrary,
  "my-folders": IconLibrary,
  favorites: IconLibrary,
  trash: IconLibrary,
  "ai-highlights": IconReview,
  "video-editor": IconProjects,
  "processing-jobs": IconPlanner,
  recordings: IconCapture,
  review: IconReview,
  planner: IconPlanner,
  settings: IconSettings,
  analytics: IconAnalytics,
  brand: IconBrand,
} as const;

export function App() {
  const [theme, setTheme] = useState<"light" | "dark">(() => localStorage.getItem("tippy-theme") === "light" ? "light" : "dark");
  const [navCollapsed, setNavCollapsed] = useState(() => localStorage.getItem("tippy-nav-collapsed") === "1");
  const [showOnboarding, setShowOnboarding] = useState(() => localStorage.getItem(ONBOARDING_KEY) !== "1");
  const importingDrop = useRef(false);
  const [route, setRoute] = useState<Route>({ name: "home" });
  const [meta, setMeta] = useState<AppMeta | null>(null);
  const [projects, setProjects] = useState<ProjectCard[]>([]);
  const [jobs, setJobs] = useState<JobListItem[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [seek, setSeek] = useState<{ ms: number; token: number } | null>(null);
  const routeRef = useRef(route);
  const workspaceGen = useRef(0);
  const projectGen = useRef(0);
  routeRef.current = route;

  const refreshWorkspace = useCallback(async () => {
    const gen = ++workspaceGen.current;
    const workspace = await listWorkspace();
    if (gen !== workspaceGen.current) {
      return;
    }
    setProjects(workspace.projects);
    setJobs(workspace.jobs);
  }, []);

  const refreshOpenProject = useCallback(async (projectId: string) => {
    const gen = ++projectGen.current;
    const next = await openProject(projectId);
    if (gen !== projectGen.current) {
      return;
    }
    setProject(next);
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let timer = 0;
    void (async () => {
      try {
        const [nextMeta] = await Promise.all([getAppMeta(), refreshWorkspace()]);
        setMeta(nextMeta);
        unlisten = await onTippyEvent(() => {
          window.clearTimeout(timer);
          timer = window.setTimeout(() => {
            void refreshWorkspace().catch((err: unknown) => {
              setError(err instanceof Error ? err.message : String(err));
            });
            const current = routeRef.current;
            if (current.name === "project") {
              void refreshOpenProject(current.projectId).catch((err: unknown) => {
                setError(err instanceof Error ? err.message : String(err));
              });
            }
          }, 120);
        });
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      window.clearTimeout(timer);
      unlisten?.();
    };
  }, [refreshOpenProject, refreshWorkspace]);

  useEffect(() => {
    const active = jobs.some((job) => {
      const state = job.state;
      return (
        state === "queued" ||
        state === "ready" ||
        state === "running" ||
        state === "retrying" ||
        state === "planning" ||
        state === "waiting_for_dependency" ||
        state === "waiting_for_tool"
      );
    });
    if (!active) {
      return;
    }
    const timer = window.setInterval(() => {
      void refreshWorkspace();
      const current = routeRef.current;
      if (current.name === "project") {
        void refreshOpenProject(current.projectId);
      }
    }, 400);
    return () => window.clearInterval(timer);
  }, [jobs, refreshOpenProject, refreshWorkspace]);

  async function handleCreate(name: string) {
    const trimmed = name.trim();
    if (!trimmed) {
      setError("project name is required");
      return;
    }
    setError(null);
    try {
      const created = await createProject(trimmed);
      setRoute({ name: "project", projectId: created.projectId });
      setProject(created);
      await refreshWorkspace();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleOpen(projectId: string) {
    setError(null);
    try {
      const opened = await openProject(projectId);
      setProject(opened);
      setRoute({ name: "project", projectId });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("tippy-theme", theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem("tippy-nav-collapsed", navCollapsed ? "1" : "0");
  }, [navCollapsed]);

  function finishOnboarding() {
    localStorage.setItem(ONBOARDING_KEY, "1");
    setShowOnboarding(false);
  }

  useEffect(() => {
    let mounted = true;
    const subscription = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (!mounted || payload.type !== "drop" || importingDrop.current) return;
      const paths = [...new Set(payload.paths.filter(isVideoFile))];
      if (!paths.length) {
        setError("Drop a supported video file to import.");
        return;
      }
      importingDrop.current = true;
      setError(null);
      void (async () => {
        const previous = routeRef.current;
        const name = paths[0].split(/[\\/]/).pop()?.replace(/\.[^.]+$/, "") || "Imported recording";
        const projectId = previous.name === "project" ? previous.projectId : (await createProject(name)).projectId;
        for (const path of paths) await importVideo(projectId, path);
        if (previous.name === "project") {
          await refreshOpenProject(projectId);
        } else if (routeRef.current === previous) {
          const opened = await openProject(projectId);
          if (routeRef.current === previous) {
            setProject(opened);
            setRoute({ name: "project", projectId });
          }
        }
      })().catch((err: unknown) => setError(String(err))).finally(() => {
        importingDrop.current = false;
        void refreshWorkspace().catch((err: unknown) => setError(String(err)));
      });
    });
    void subscription.catch((err: unknown) => { if (mounted) setError(String(err)); });
    return () => {
      mounted = false;
      void subscription.then((unlisten) => unlisten(), () => undefined);
    };
  }, [refreshOpenProject, refreshWorkspace]);

  async function handleImport() {
    if (!project) {
      return;
    }
    setError(null);
    const path = await pickVideo();
    if (!path) {
      return;
    }
    const projectId = project.projectId;
    await importVideo(projectId, path);
    await refreshOpenProject(projectId);
    await refreshWorkspace();
  }

  async function handleExport(mediaId: string) {
    if (!project) {
      return;
    }
    setError(null);
    const projectId = project.projectId;
    await exportVideo(projectId, mediaId);
    await refreshOpenProject(projectId);
    await refreshWorkspace();
  }

  async function handleCreateShort(momentId: string) {
    if (!project) {
      return;
    }
    setError(null);
    const projectId = project.projectId;
    await createShort(projectId, momentId);
    await refreshOpenProject(projectId);
    await refreshWorkspace();
  }

  async function handleUndoShort(sequenceId: string) {
    if (!project) {
      return;
    }
    setError(null);
    const projectId = project.projectId;
    const next = await undoShortChange(projectId, sequenceId);
    setProject(next);
    await refreshWorkspace();
  }

  async function handleAcceptShort(sequenceId: string) {
    if (!project) {
      return;
    }
    setError(null);
    const next = await acceptShortChanges(project.projectId, sequenceId);
    setProject(next);
  }

  async function handleEdit(edit: TimelineEdit) {
    if (!project) {
      return;
    }
    setError(null);
    const next = await editTimeline(project.projectId, edit);
    setProject(next);
    await refreshWorkspace();
  }

  async function handleExportShort(sequenceId: string) {
    if (!project) {
      return;
    }
    setError(null);
    const projectId = project.projectId;
    await exportShort(projectId, sequenceId);
    await refreshOpenProject(projectId);
    await refreshWorkspace();
  }

  async function handleCancel(job: JobListItem) {
    const next = await cancelJob(job.projectId, job.jobId);
    if (project?.projectId === job.projectId) {
      setProject(next);
    }
    await refreshWorkspace();
  }

  function requestSeek(ms: number) {
    setSeek({ ms, token: Date.now() });
  }

  const accountLabel =
    meta?.account.label ?? "Waiting for the shared StreamersTip identity contract";

  return (
    <>
      <div className="app-atmosphere" aria-hidden="true" />
      <div className={navCollapsed ? "app-shell nav-collapsed" : "app-shell"}>
        <header className="topbar">
          <div className="brand-lockup">
            <span className="wordmark">StreamersTip</span>
            <span className="product-name">Tippy Studio</span>
          </div>
          <input className="search" placeholder="Search" disabled aria-label="Search" />
          <button
            type="button"
            className="ghost"
            aria-label={navCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-pressed={navCollapsed}
            onClick={() => setNavCollapsed((value) => !value)}
          >
            {navCollapsed ? "Expand" : "Collapse"}
          </button>
          <button type="button" className="ghost" aria-label="Light theme" aria-pressed={theme === "light"}
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
            {theme === "dark" ? "Light" : "Dark"}
          </button>
          <div className="avatar" title={accountLabel} aria-label={accountLabel}>
            <IconUser />
          </div>
        </header>
        <nav className="nav" aria-label="Primary">
          {SHELL_NAV.map((item) => {
            const Icon = NAV_ICONS[item.id as keyof typeof NAV_ICONS] ?? IconLibrary;
            const isCreate = item.id === "create";
            const target = item.target;
            const active =
              (item.id === "overview" && route.name === "home" && !isCreate) ||
              (item.id === "projects" &&
                (route.name === "projects" || route.name === "project")) ||
              (item.id === "capture" && route.name === "capture") ||
              (target.kind === "review" && route.name === "review") ||
              (target.kind === "planner" && route.name === "planner") ||
              (target.kind === "highlights" && route.name === "highlights") ||
              (target.kind === "edit-clip" && route.name === "edit-clip") ||
              (target.kind === "settings" && route.name === "settings") ||
              (target.kind === "library" &&
                route.name === "library" &&
                route.filter === libraryFilterFromNav(target.filter)) ||
              (route.name === "placeholder" &&
                target.kind === "placeholder" &&
                route.id === target.id);
            return (
              <button
                key={item.id}
                type="button"
                className={[
                  "nav-item",
                  isCreate ? "nav-create" : "",
                  active ? "active" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                title={item.label}
                data-testid={`nav-${item.testId}`}
                onClick={() => {
                  if (target.kind === "home" || item.id === "create") {
                    setRoute({ name: "home" });
                  }
                  if (item.id === "create") {
                    window.setTimeout(() => {
                      document.getElementById("project-name")?.focus();
                    }, 0);
                  }
                  if (target.kind === "projects") {
                    setRoute({ name: "projects" });
                  }
                  if (target.kind === "capture") {
                    setRoute({ name: "capture" });
                  }
                  if (target.kind === "review") setRoute({ name: "review" });
                  if (target.kind === "planner") setRoute({ name: "planner" });
                  if (target.kind === "highlights") {
                    setRoute({ name: "highlights" });
                  }
                  if (target.kind === "edit-clip") {
                    setRoute({ name: "edit-clip" });
                  }
                  if (target.kind === "settings") {
                    setRoute({ name: "settings" });
                  }
                  if (target.kind === "library") {
                    setRoute({
                      name: "library",
                      filter: libraryFilterFromNav(target.filter),
                    });
                  }
                  if (target.kind === "placeholder") {
                    setRoute({ name: "placeholder", id: target.id });
                  }
                }}
              >
                <Icon />
                <span className="nav-label">{item.label}</span>
              </button>
            );
          })}
        </nav>
        <main className="main">
          {error ? <p className="banner">{error}</p> : null}
          {route.name === "home" ? (
            <HomeView
              projects={projects}
              accountLabel={accountLabel}
              onCreate={handleCreate}
              onOpen={(id) => void handleOpen(id)}
              onAskTippy={async (text) => {
                const command = interpretAskTippyCommand(text);
                const guided = messageForAskTippyCommand(command);
                if (command.kind === "prepare_planner") setRoute({ name: "planner" });
                if (command.kind === "find_highlights") setRoute({ name: "highlights" });
                if (command.kind === "improve_clip") setRoute({ name: "review" });
                if (guided && command.kind !== "unknown") return guided;
                const reply = await submitTippy(text, project?.projectId);
                if (reply.hits[0]) {
                  requestSeek(reply.hits[0].startMs);
                }
                if (project) {
                  await refreshOpenProject(project.projectId);
                  await refreshWorkspace();
                }
                if (reply.handled || reply.connected) {
                  return reply.message;
                }
                return TIPPY_NOT_CONNECTED;
              }}
            />
          ) : null}
          {route.name === "planner" ? <PlannerView /> : null}
          {route.name === "capture" ? (
            <CaptureView
              deviceId={meta?.account.ownerId ?? "this-pc"}
              chatEnabled={meta?.flags.desktopChatReplay ?? false}
              vodEnabled={meta?.flags.desktopVodIntelligence ?? false}
              vodScannerCli={meta?.vodScannerCli ?? ""}
              vodWorkDir={meta?.dataDir ? meta.dataDir + "/vod" : ""}
              recordingPath={project?.media[0]?.originalPath ?? ""}
            />
          ) : null}
          {route.name === "projects" ? (
            <ProjectsView
              projects={projects}
              onCreate={handleCreate}
              onOpen={(id) => void handleOpen(id)}
            />
          ) : null}
          {(route.name === "highlights" || route.name === "review") && (() => {
            const openHighlight = async (itemId: string, version: string | null) => {
              const opened = await projectFromHighlight(itemId, version);
              setProject(opened);
              setRoute({ name: "project", projectId: opened.projectId });
              await refreshWorkspace();
            };
            return route.name === "review"
              ? <ApprovalsView onOpenHighlight={openHighlight} />
              : <LibraryView highlights onOpenHighlight={openHighlight} />;
          })()}
          {route.name === "library" ? (
            <LibraryView
              projectId={project?.projectId ?? null}
              projectMedia={project?.media ?? []}
              initialFilter={route.filter}
            />
          ) : null}
          {route.name === "placeholder" ? (
            <EmptyDestinationView id={route.id} />
          ) : null}
          {route.name === "edit-clip" ? (
            <EditClipView
              project={project}
              projects={projects}
              previewOrigin={meta?.previewOrigin ?? ""}
              onOpen={(id) => void handleOpen(id).then(() => setRoute({ name: "edit-clip" }))}
              onEdit={handleEdit}
              onExportAssembly={async (orientation, settings, previewOnly) => {
                if (!project) {
                  return;
                }
                await exportAssembly(project.projectId, orientation, settings, previewOnly);
                await refreshOpenProject(project.projectId);
                await refreshWorkspace();
              }}
              onImport={project ? handleImport : undefined}
            />
          ) : null}
          {route.name === "settings" ? (
            <SettingsView
              meta={meta}
              theme={theme}
              onThemeChange={setTheme}
              onReplayOnboarding={() => {
                localStorage.removeItem(ONBOARDING_KEY);
                setShowOnboarding(true);
              }}
            />
          ) : null}
          {route.name === "project" && project ? (
            <ProjectView
              project={project}
              engineReady={meta?.engine.ready ?? false}
              engineMessage={
                meta?.engine.message ??
                "FFmpeg was not found. Install the apt package `ffmpeg`."
              }
              previewOrigin={meta?.previewOrigin ?? ""}
              seekToken={seek?.token ?? 0}
              seekMs={seek?.ms ?? null}
              onSeek={requestSeek}
              onImport={handleImport}
              onAnalyze={meta?.flags.desktopVodIntelligence && meta.vodScannerCli ? () => setRoute({ name: "capture" }) : undefined}
              onExport={handleExport}
              onCreateShort={handleCreateShort}
              onPauseJob={async (jobId) => {
                if (!project) {
                  return;
                }
                setError(null);
                const next = await pauseJob(project.projectId, jobId);
                setProject(next);
                await refreshWorkspace();
              }}
              onResumeJob={async (jobId) => {
                if (!project) {
                  return;
                }
                setError(null);
                const next = await resumeJob(project.projectId, jobId);
                setProject(next);
                await refreshWorkspace();
              }}
              onCancelJob={async (jobId) => {
                if (!project) {
                  return;
                }
                setError(null);
                const next = await cancelJob(project.projectId, jobId);
                setProject(next);
                await refreshWorkspace();
              }}
              onRetryJob={async (jobId) => {
                if (!project) {
                  return;
                }
                setError(null);
                const next = await retryJob(project.projectId, jobId);
                setProject(next);
                await refreshWorkspace();
              }}
              onUndoShort={handleUndoShort}
              onAcceptShort={handleAcceptShort}
              onExportShort={handleExportShort}
              onEdit={handleEdit}
              onExportAssembly={async (orientation, settings, previewOnly) => {
                await exportAssembly(project.projectId, orientation, settings, previewOnly);
                await refreshOpenProject(project.projectId);
                await refreshWorkspace();
              }}
            />
          ) : null}
        </main>
        <JobBar jobs={jobs} onCancel={(job) => void handleCancel(job)} />
      </div>
      {showOnboarding ? <OnboardingOverlay onDone={finishOnboarding} /> : null}
    </>
  );
}
