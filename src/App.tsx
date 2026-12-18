import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useCallback, useEffect, useRef, useState } from "react";

import { listen } from "@tauri-apps/api/event";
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
  guardSimulateEmergency,
  importVideo,
  listLibrary,
  listWorkspace,
  onTippyEvent,
  openProject,
  projectFromHighlight,
  pickVideo,
  requestPlaybackProxy,
  requestPreviewWindow,
  startMediaAnalysis,
  undoShortChange,
} from "./api";
import { defaultAssemblyLayout } from "./lib/exportCompositionSpec";
import { isCanonicalCheckpointJob } from "./lib/longformCancelResume";
import { findProjectIdForSource, isVideoFile } from "./lib/library";
import { EmergencyPausePopup } from "./components/EmergencyPausePopup";
import { TippyActivityCenter } from "./components/TippyActivityCenter";
import {
  IconAnalytics,
  IconBell,
  IconBrand,
  IconCapture,
  IconChat,
  IconHome,
  IconLibrary,
  IconMoon,
  IconPlanner,
  IconPlus,
  IconProjects,
  IconReview,
  IconSettings,
  IconSidebarCollapse,
  IconSidebarExpand,
  IconSparkles,
  IconSun,
  IconUser,
} from "./components/Icons";
import type { AppMeta, JobListItem, Project, ProjectCard, TimelineEdit } from "./types";
import type { LibraryNavFilter, PlaceholderDestinationId } from "./lib/nav";
import { SHELL_NAV, SHELL_SETTINGS_NAV } from "./lib/nav";
import type { LibraryFilter } from "./lib/library";
import { bindWindowResizeStability } from "./lib/layoutStability";
import {
  isMediaOnlyImportJobSet,
} from "./lib/mediaOnlyImport";
import { isJobActive } from "./lib/processingStages";
import {
  clearLastProjectId,
  readLastProjectId,
  writeLastProjectId,
} from "./lib/lastProject";
import { parseT1OpenProjectId } from "./lib/t1Automation";
import {
  normalizeLegacyDeviceLabel,
  savedOnDeviceLabel,
} from "./lib/localDeviceLabel";
import { useTippyGuard } from "./lib/useTippyGuard";
import { CaptureView } from "./views/CaptureView";
import { EditClipView } from "./views/EditClipView";
import { ResultsGalleryView } from "./views/ResultsGalleryView";
import { shouldAutoOpenResultsGallery } from "./lib/resultsGallery";
import { EmptyDestinationView } from "./views/EmptyDestinationView";
import { ApprovalsView } from "./views/ApprovalsView";
import { HomeView } from "./views/HomeView";
import { AskTippyView } from "./views/AskTippyView";
import { HighlightsEmptyView } from "./views/HighlightsEmptyView";
import {
  SHOW_ADVANCED_EDITOR,
  SHOW_PERSISTENT_CHAT_RAIL,
  SHOW_PLANNER_NAV,
} from "./lib/v1ClippingSurface";
import { LibraryView } from "./views/LibraryView";
import { NewProjectView, type NewProjectPhase } from "./views/NewProjectView";
import { OnboardingOverlay } from "./views/OnboardingOverlay";
import { PlannerView } from "./views/PlannerView";
import { ProjectView } from "./views/ProjectView";
import { ProjectsView } from "./views/ProjectsView";
import { SettingsView } from "./views/SettingsView";
import type { IntelligenceMode } from "./obs/intelligenceMode";
import streamersTipLogo from "./assets/streamerstip-geometric-logo.png";

const ONBOARDING_KEY = "tippy-onboarding-done";

type Route =
  | { name: "home" }
  | { name: "projects" }
  | { name: "project"; projectId: string }
  | { name: "capture" }
  | { name: "highlights" }
  | { name: "results-gallery"; projectId: string }
  | { name: "review" }
  | { name: "planner" }
  | { name: "edit-clip" }
  | { name: "settings" }
  | { name: "tippy" }
  | { name: "new-project"; phase?: NewProjectPhase; projectId?: string; focus?: "import" | "obs" }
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
  library: IconLibrary,
  "tippy-ai": IconChat,
  "ai-highlights": IconSparkles,
  settings: IconSettings,
  capture: IconCapture,
  create: IconPlus,
  "all-videos": IconLibrary,
  "my-folders": IconLibrary,
  favorites: IconLibrary,
  trash: IconLibrary,
  "video-editor": IconProjects,
  "processing-jobs": IconPlanner,
  recordings: IconCapture,
  review: IconReview,
  planner: IconPlanner,
  analytics: IconAnalytics,
  templates: IconPlanner,
  brand: IconBrand,
  integrations: IconCapture,
} as const;

export function App() {
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    const saved = localStorage.getItem("tippy-theme");
    if (saved === "dark" || saved === "light") return saved;
    return "light";
  });
  const [navCollapsed, setNavCollapsed] = useState(() => localStorage.getItem("tippy-nav-collapsed") === "1");
  const [accountOpen, setAccountOpen] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(() => localStorage.getItem(ONBOARDING_KEY) !== "1");
  const importingDrop = useRef(false);
  const resumeInFlight = useRef(false);
  const [route, setRoute] = useState<Route>({ name: "home" });
  const [meta, setMeta] = useState<AppMeta | null>(null);
  const [projects, setProjects] = useState<ProjectCard[]>([]);
  const [jobs, setJobs] = useState<JobListItem[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [readyNotice, setReadyNotice] = useState<string | null>(null);
  const previousJobsRef = useRef<JobListItem[]>([]);
  const [seek, setSeek] = useState<{ ms: number; token: number } | null>(null);
  const routeRef = useRef(route);
  const projectIdRef = useRef<string | null>(null);
  const workspaceGen = useRef(0);
  const projectGen = useRef(0);
  routeRef.current = route;
  projectIdRef.current = project?.projectId ?? null;
  const tippyGuard = useTippyGuard({ jobs, project });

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
        // ED-016: restore last opened project into Home studio on cold start.
        const lastProjectId = readLastProjectId();
        if (lastProjectId && routeRef.current.name === "home") {
          try {
            const opened = await openProject(lastProjectId);
            setProject(opened);
            writeLastProjectId(opened.projectId);
            setRoute({ name: "home" });
          } catch {
            clearLastProjectId();
          }
        }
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
            if (current.name === "new-project" && current.projectId) {
              void refreshOpenProject(current.projectId).catch((err: unknown) => {
                setError(err instanceof Error ? err.message : String(err));
              });
            }
            if (current.name === "results-gallery") {
              void refreshOpenProject(current.projectId).catch((err: unknown) => {
                setError(err instanceof Error ? err.message : String(err));
              });
            }
            // ED-017: Home/edit-clip studio must refresh while probe/preview jobs complete.
            if (
              (current.name === "home" || current.name === "edit-clip") &&
              projectIdRef.current
            ) {
              void refreshOpenProject(projectIdRef.current).catch((err: unknown) => {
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
    if (project?.projectId) {
      writeLastProjectId(project.projectId);
    }
  }, [project?.projectId]);

  useEffect(() => {
    const previous = previousJobsRef.current;
    previousJobsRef.current = jobs;
    if (previous.length === 0) {
      return;
    }
    const completedNow = jobs.filter((job) => job.state === "completed");
    const wasActive = previous.some(
      (job) => job.state === "running" || job.state === "queued" || job.state === "retrying",
    );
    const nowIdle = jobs.every((job) => job.state !== "running" && job.state !== "queued");
    if (wasActive && nowIdle && completedNow.length > 0 && (project?.moments.length ?? 0) > 0) {
      setReadyNotice("Highlights are ready to review.");
    }
  }, [jobs, project?.moments.length]);

  useEffect(() => {
    if (route.name !== "highlights" || project) {
      return;
    }
    const lastProjectId = readLastProjectId();
    if (!lastProjectId) {
      return;
    }
    void openProject(lastProjectId)
      .then((opened) => {
        setProject(opened);
      })
      .catch(() => {
        clearLastProjectId();
      });
  }, [route.name, project]);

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
      if (current.name === "new-project" && current.projectId) {
        void refreshOpenProject(current.projectId);
      }
      if (current.name === "results-gallery") {
        void refreshOpenProject(current.projectId);
      }
      if (
        (current.name === "home" ||
          current.name === "projects" ||
          current.name === "edit-clip") &&
        projectIdRef.current
      ) {
        void refreshOpenProject(projectIdRef.current);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [jobs, refreshOpenProject, refreshWorkspace]);

  async function handleOpen(projectId: string) {
    setError(null);
    try {
      const opened = await openProject(projectId);
      setProject(opened);
      writeLastProjectId(opened.projectId);
      if (opened.moments.length > 0) {
        setRoute({ name: "results-gallery", projectId: opened.projectId });
        return;
      }
      setRoute({ name: "home" });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function handleNewProject(focus?: "import" | "obs") {
    setRoute({ name: "new-project", phase: "setup", focus });
  }

  async function handleNewProjectImport(path: string, _mode: IntelligenceMode) {
    setError(null);
    const catalog = await listLibrary();
    const existingId = findProjectIdForSource(catalog.items, path);
    if (existingId) {
      const opened = await openProject(existingId);
      setProject(opened);
      const hasPausedOrActive = opened.jobs.some(
        (job) => isJobActive(job.state) || job.state === "paused",
      );
      const allComplete =
        opened.jobs.length > 0 && opened.jobs.every((job) => job.state === "completed");
      const mediaOnly = opened.moments.length === 0 && isMediaOnlyImportJobSet(opened.jobs);
      if (hasPausedOrActive) {
        setRoute({ name: "new-project", phase: "processing", projectId: existingId });
      } else if (allComplete && mediaOnly) {
        setRoute({ name: "home" });
      } else if (allComplete && opened.moments.length > 0) {
        setRoute({ name: "results-gallery", projectId: existingId });
      } else {
        setRoute(
          opened.moments.length > 0
            ? { name: "results-gallery", projectId: existingId }
            : { name: "home" },
        );
      }
      await refreshWorkspace();
      return;
    }
    const fileName = path.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, "") || "Imported recording";
    const created = await createProject(fileName);
    const imported = await importVideo(created.projectId, path);
    setProject(imported);
    setRoute({ name: "home" });
    await refreshWorkspace();
  }

  async function openProcessingProject(projectId: string, phase: NewProjectPhase = "processing") {
    setError(null);
    const opened = await openProject(projectId);
    setProject(opened);
    setRoute({ name: "new-project", phase, projectId });
  }

  useEffect(() => {
    return bindWindowResizeStability({ debounceMs: 140 });
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("tippy-theme", theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem("tippy-nav-collapsed", navCollapsed ? "1" : "0");
  }, [navCollapsed]);

  useEffect(() => {
    if (route.name !== "new-project" || route.phase !== "processing" || !project) {
      return;
    }
    const projectJobs = jobs.filter((job) => job.projectId === project.projectId);
    if (projectJobs.length === 0) {
      return;
    }
    const anyActive = projectJobs.some((job) => isJobActive(job.state) || job.state === "paused");
    const allComplete = projectJobs.every((job) => job.state === "completed");
    if (!anyActive && allComplete) {
      // Content-ready completion is reserved for AI / clip results.
      // Media-only import never parks on a separate completion screen.
      if (project.moments.length === 0) {
        setRoute({ name: "home" });
        return;
      }
      if (
        shouldAutoOpenResultsGallery({
          momentsCount: project.moments.length,
          analysisComplete: true,
        })
      ) {
        setRoute({ name: "results-gallery", projectId: project.projectId });
        return;
      }
      setRoute({ name: "new-project", phase: "complete", projectId: project.projectId });
    }
  }, [route, project, jobs]);

  useEffect(() => {
    function applyNavigate(detail: string) {
      if (detail === "home") setRoute({ name: "home" });
      if (detail === "projects") setRoute({ name: "projects" });
      if (detail === "capture") setRoute({ name: "capture" });
      if (detail === "highlights") {
        setRoute({ name: "highlights" });
      }
      if (detail === "review") setRoute({ name: "review" });
      if (detail === "planner" && SHOW_PLANNER_NAV) setRoute({ name: "planner" });
      if (detail === "edit-clip" && SHOW_ADVANCED_EDITOR) setRoute({ name: "edit-clip" });
      if (detail === "settings") setRoute({ name: "settings" });
      if (detail === "tippy") setRoute({ name: "tippy" });
      if (detail === "new-project") setRoute({ name: "new-project", phase: "setup" });
      if (detail === "library") setRoute({ name: "library", filter: "all" });
    }
    function onNavigate(event: Event) {
      applyNavigate((event as CustomEvent<string>).detail);
    }
    window.addEventListener("tippy-navigate", onNavigate as EventListener);
    let unlistenNav: (() => void) | undefined;
    let unlistenTheme: (() => void) | undefined;
    let unlistenSim: (() => void) | undefined;
    let unlistenSidebar: (() => void) | undefined;
    void listen<string>("tippy://t1/navigate", (event) => {
      applyNavigate(String(event.payload ?? ""));
    }).then((fn) => {
      unlistenNav = fn;
    });
    void listen<string>("tippy://t1/theme", (event) => {
      const next = String(event.payload ?? "");
      if (next === "light" || next === "dark") setTheme(next);
    }).then((fn) => {
      unlistenTheme = fn;
    });
    void listen<string>("tippy://t1/sidebar", (event) => {
      const next = String(event.payload ?? "").trim();
      if (next === "collapse") {
        setNavCollapsed(true);
        localStorage.setItem("tippy-nav-collapsed", "1");
      } else if (next === "expand") {
        setNavCollapsed(false);
        localStorage.setItem("tippy-nav-collapsed", "0");
      }
    }).then((fn) => {
      unlistenSidebar = fn;
    });
    void listen("tippy://t1/simulate-emergency", () => {
      void guardSimulateEmergency();
    }).then((fn) => {
      unlistenSim = fn;
    });
    return () => {
      window.removeEventListener("tippy-navigate", onNavigate as EventListener);
      unlistenNav?.();
      unlistenTheme?.();
      unlistenSim?.();
      unlistenSidebar?.();
    };
  }, []);

  useEffect(() => {
    if (!meta?.t1Automation) return;
    let unlistenOpen: (() => void) | undefined;
    void listen<string>("tippy://t1/open-project", (event) => {
      const projectId = parseT1OpenProjectId(String(event.payload ?? ""));
      if (!projectId) return;
      setError(null);
      void openProject(projectId)
        .then((opened) => {
          setProject(opened);
          writeLastProjectId(opened.projectId);
          setRoute({ name: "home" });
        })
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : String(err));
        });
    }).then((fn) => {
      unlistenOpen = fn;
    });
    return () => unlistenOpen?.();
  }, [meta?.t1Automation]);

  useEffect(() => {
    if (!meta?.t1Automation) return;
    setNavCollapsed(false);
    localStorage.setItem("tippy-nav-collapsed", "0");
    localStorage.setItem(ONBOARDING_KEY, "1");
    setShowOnboarding(false);
  }, [meta?.t1Automation]);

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
        // ED-018: always bind the imported project to Home studio even if route changed mid-drop.
        if (previous.name === "project") {
          await refreshOpenProject(projectId);
          setRoute({ name: "home" });
        } else {
          const opened = await openProject(projectId);
          setProject(opened);
          setRoute({ name: "home" });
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

  async function handleFindHighlights(projectId?: string) {
    const opened =
      projectId && project?.projectId !== projectId
        ? await openProject(projectId)
        : project;
    if (!opened) {
      handleNewProject("import");
      return;
    }
    const media = opened.media[opened.media.length - 1];
    if (!media) {
      setError("No imported recording is available to analyze.");
      return;
    }
    setError(null);
    try {
      const next = await startMediaAnalysis(opened.projectId, media.mediaId);
      setProject(next);
      setRoute({
        name: "new-project",
        phase: "processing",
        projectId: opened.projectId,
      });
      await refreshWorkspace();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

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

  function requestSeek(ms: number) {
    setSeek({ ms, token: Date.now() });
  }

  const hostPlatform = meta?.hostPlatform;
  const rawAccountLabel = meta?.account.label?.trim() ?? "";
  const accountLabel = normalizeLegacyDeviceLabel(rawAccountLabel, hostPlatform);
  const savedOnLabel = savedOnDeviceLabel(hostPlatform);

  const projectTitle = project?.name ?? null;
  const showProjectHeader =
    Boolean(projectTitle) &&
    (route.name === "home" ||
      route.name === "project" ||
      route.name === "edit-clip" ||
      route.name === "new-project" ||
      route.name === "library" ||
      route.name === "results-gallery" ||
      route.name === "highlights");
  const showStudioWorkspace =
    SHOW_ADVANCED_EDITOR && (route.name === "home" || route.name === "edit-clip");

  return (
    <>
      <div className="app-atmosphere" aria-hidden="true" />
      <div
        className={navCollapsed ? "app-shell tippy-studio-shell nav-collapsed" : "app-shell tippy-studio-shell"}
        data-persistent-chat-rail={SHOW_PERSISTENT_CHAT_RAIL ? "on" : "off"}
      >
        <header className="topbar studio-topbar">
          <div className="brand-lockup">
            <img
              className="brand-mark"
              src={streamersTipLogo}
              alt="StreamersTip"
              width={32}
              height={32}
            />
            <span className="brand-wordmark">StreamersTip</span>
            <span className="brand-divider" aria-hidden="true" />
            <div className="brand-copy">
              <span className="wordmark">
                <span className="wordmark-product">Tippy Studio</span>
                <em>BETA</em>
              </span>
              <span className="product-name">Create · Edit · Repurpose · Publish</span>
            </div>
          </div>
          {showProjectHeader ? (
            <div className="topbar-project">
              <strong>{projectTitle}</strong>
              <span>{savedOnLabel}</span>
            </div>
          ) : showStudioWorkspace ? (
            <div className="topbar-project topbar-project-idle">
              <strong>No project open</strong>
              <span>Import a video to begin</span>
            </div>
          ) : null}
          <div className="topbar-actions">
            {showStudioWorkspace && project ? (
              <>
                <button
                  type="button"
                  className="ghost"
                  title="Undo"
                  onClick={() => {
                    void editTimeline(project.projectId, { op: "undo" })
                      .then((next) => setProject(next))
                      .catch((err: unknown) => setError(String(err)));
                  }}
                >
                  Undo
                </button>
                <button
                  type="button"
                  className="ghost"
                  title="Redo"
                  onClick={() => {
                    void editTimeline(project.projectId, { op: "redo" })
                      .then((next) => setProject(next))
                      .catch((err: unknown) => setError(String(err)));
                  }}
                >
                  Redo
                </button>
                <button
                  type="button"
                  className="ghost"
                  title="Export"
                  onClick={() => {
                    void exportAssembly(
                      project.projectId,
                      "horizontal",
                      defaultAssemblyLayout(),
                    ).catch((err: unknown) => setError(String(err)));
                  }}
                >
                  Export
                </button>
              </>
            ) : null}
            <button
              type="button"
              className="ghost icon-button"
              aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
              aria-pressed={theme === "light"}
              title={theme === "dark" ? "Light theme" : "Dark theme"}
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            >
              {theme === "dark" ? <IconSun /> : <IconMoon />}
            </button>
            <button
              type="button"
              className="ghost icon-button"
              aria-label="Ask Tippy"
              title="Ask Tippy"
              data-testid="header-ask-tippy"
              onClick={() => setRoute({ name: "tippy" })}
            >
              <IconChat />
            </button>
            <button
              type="button"
              className="ghost icon-button"
              aria-label="Notifications"
              title="Notifications"
            >
              <IconBell />
            </button>
            <div className="account-menu">
              <button
                type="button"
                className="avatar"
                title={accountLabel}
                aria-label={`Account: ${accountLabel}`}
                aria-expanded={accountOpen}
                aria-haspopup="menu"
                onClick={() => setAccountOpen((open) => !open)}
              >
                <IconUser />
              </button>
              {accountOpen ? (
                <div className="account-dropdown" role="menu">
                  <p className="account-dropdown-label">{accountLabel}</p>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAccountOpen(false);
                      setRoute({ name: "settings" });
                    }}
                  >
                    Settings
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAccountOpen(false);
                      setTheme(theme === "dark" ? "light" : "dark");
                    }}
                  >
                    {theme === "dark" ? "Light theme" : "Dark theme"}
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </header>
        <nav className="nav studio-nav" aria-label="Primary">
          <button
            type="button"
            className="nav-item nav-create"
            title="New Project"
            data-testid="nav-create"
            onClick={() => handleNewProject()}
          >
            <IconPlus />
            <span className="nav-label">New Project</span>
          </button>
          <div className="nav-primary">
            {SHELL_NAV.map((item) => {
              const Icon = NAV_ICONS[item.id as keyof typeof NAV_ICONS] ?? IconLibrary;
              const target = item.target;
              const active =
                (item.id === "overview" && route.name === "home") ||
                (item.id === "projects" && route.name === "projects") ||
                (item.id === "tippy-ai" && route.name === "tippy") ||
                (item.id === "capture" && route.name === "capture") ||
                (item.id === "ai-highlights" &&
                  (route.name === "highlights" || route.name === "results-gallery")) ||
                (target.kind === "placeholder" &&
                  route.name === "placeholder" &&
                  route.id === target.id) ||
                (item.id === "library" &&
                  route.name === "library" &&
                  route.filter === "all");
              return (
                <button
                  key={item.id}
                  type="button"
                  className={["nav-item", active ? "active" : ""].filter(Boolean).join(" ")}
                  title={item.label}
                  data-testid={`nav-${item.testId}`}
                  onClick={() => {
                    if (target.kind === "home") setRoute({ name: "home" });
                    if (target.kind === "projects") setRoute({ name: "projects" });
                    if (target.kind === "capture") setRoute({ name: "capture" });
                    if (target.kind === "highlights") {
                      if (project?.moments.length) {
                        setRoute({ name: "results-gallery", projectId: project.projectId });
                      } else {
                        setRoute({ name: "highlights" });
                      }
                    }
                    if (target.kind === "review") setRoute({ name: "review" });
                    if (target.kind === "planner" && SHOW_PLANNER_NAV) {
                      setRoute({ name: "planner" });
                    }
                    if (target.kind === "settings") setRoute({ name: "settings" });
                    if (target.kind === "tippy") setRoute({ name: "tippy" });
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
          </div>
          <div className="nav-footer">
            <TippyActivityCenter
              jobs={jobs}
              projects={projects}
              preferredProjectId={project?.projectId ?? null}
              collapsed={navCollapsed}
              guard={tippyGuard.snapshot}
              emergency={tippyGuard.emergency}
              onViewProgress={(projectId) => void openProcessingProject(projectId, "processing")}
              onOpenProject={(projectId) => void handleOpen(projectId)}
              onResumeAnalysis={(projectId) => {
                void (async () => {
                  if (resumeInFlight.current) return;
                  resumeInFlight.current = true;
                  try {
                    const opened =
                      project?.projectId === projectId
                        ? project
                        : await openProject(projectId);
                    setProject(opened);
                    const cancelled = opened.jobs.find((job) =>
                      isCanonicalCheckpointJob(job),
                    );
                    if (!cancelled) {
                      setRoute({ name: "home" });
                      return;
                    }
                    const next = await resumeJob(opened.projectId, cancelled.jobId);
                    setProject(next);
                    setRoute({
                      name: "new-project",
                      phase: "processing",
                      projectId: opened.projectId,
                    });
                    await refreshWorkspace();
                  } catch (err) {
                    setError(err instanceof Error ? err.message : String(err));
                    setRoute({ name: "home" });
                  } finally {
                    resumeInFlight.current = false;
                  }
                })();
              }}
              onOpenQueue={() => setRoute({ name: "new-project", phase: "queue" })}
              onOpenGuard={() => setRoute({ name: "settings" })}
              onAskTippy={() => setRoute({ name: "tippy" })}
              onReviewHighlights={() => {
                if (project?.moments.length) {
                  setRoute({ name: "results-gallery", projectId: project.projectId });
                  return;
                }
                setRoute({ name: "highlights" });
              }}
            />
            <button
              type="button"
              className={["nav-item", route.name === "settings" ? "active" : ""].filter(Boolean).join(" ")}
              title={SHELL_SETTINGS_NAV.label}
              data-testid={`nav-${SHELL_SETTINGS_NAV.testId}`}
              onClick={() => setRoute({ name: "settings" })}
            >
              <IconSettings />
              <span className="nav-label">{SHELL_SETTINGS_NAV.label}</span>
            </button>
            <button
              type="button"
              className="nav-item nav-collapse"
              aria-label={navCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-pressed={navCollapsed}
              data-testid="nav-collapse"
              title={navCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              onClick={() => setNavCollapsed((value) => !value)}
            >
              {navCollapsed ? <IconSidebarExpand /> : <IconSidebarCollapse />}
              <span className="nav-label">{navCollapsed ? "Expand sidebar" : "Collapse sidebar"}</span>
            </button>
          </div>
        </nav>
        <main className="main">
          {error ? <p className="banner">{error}</p> : null}
          {readyNotice ? (
            <p className="banner" data-testid="highlights-ready-notice" role="status">
              {readyNotice}
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setReadyNotice(null);
                  if (project?.moments.length) {
                    setRoute({ name: "results-gallery", projectId: project.projectId });
                  }
                }}
              >
                Open Highlights
              </button>
            </p>
          ) : null}
          {route.name === "home" ? (
            <HomeView
              projects={projects}
              jobs={jobs}
              project={project}
              previewOrigin={meta?.previewOrigin ?? ""}
              dataDir={meta?.dataDir ?? ""}
              onRequestPreviewWindow={
                project
                  ? async (mediaId, startMs, prefetch) => {
                      const next = await requestPreviewWindow(
                        project.projectId,
                        mediaId,
                        startMs,
                        prefetch,
                      );
                      setProject(next);
                    }
                  : undefined
              }
              onOpen={(id) => void handleOpen(id)}
              onOpenProjects={() => setRoute({ name: "projects" })}
              onOpenHighlights={() => setRoute({ name: "highlights" })}
              onNewProject={() => handleNewProject()}
              onImportVideo={() => handleNewProject("import")}
              onViewProgress={(projectId) => void openProcessingProject(projectId, "processing")}
            />
          ) : null}
          {route.name === "tippy" ? (
            <AskTippyView
              onOpenHome={() => setRoute({ name: "home" })}
              onOpenHighlights={() => setRoute({ name: "highlights" })}
              onNewProject={() => handleNewProject()}
            />
          ) : null}
          {route.name === "planner" && SHOW_PLANNER_NAV ? <PlannerView /> : null}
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
              jobs={jobs}
              error={error}
              onNewProject={() => handleNewProject()}
              onOpen={(id) => void handleOpen(id)}
              onViewProgress={(projectId) => void openProcessingProject(projectId, "processing")}
              onFindHighlights={(projectId) => {
                void handleFindHighlights(projectId);
              }}
              onResume={(projectId) => {
                void (async () => {
                  if (resumeInFlight.current) return;
                  resumeInFlight.current = true;
                  try {
                    const opened =
                      project?.projectId === projectId
                        ? project
                        : await openProject(projectId);
                    setProject(opened);
                    const target =
                      opened.jobs.find((job) => isCanonicalCheckpointJob(job)) ??
                      opened.jobs.find(
                        (job) =>
                          job.state === "paused" ||
                          job.state === "failed" ||
                          job.state === "cancelled",
                      );
                    if (!target) {
                      setRoute({ name: "projects" });
                      return;
                    }
                    const next = await resumeJob(opened.projectId, target.jobId);
                    setProject(next);
                    setRoute({ name: "projects" });
                    await refreshWorkspace();
                  } catch (err) {
                    setError(err instanceof Error ? err.message : String(err));
                    setRoute({ name: "projects" });
                  } finally {
                    resumeInFlight.current = false;
                  }
                })();
              }}
            />
          ) : null}
          {route.name === "review" ? (
            <ApprovalsView
              onOpenHighlight={async (itemId, version) => {
                const opened = await projectFromHighlight(itemId, version);
                setProject(opened);
                setRoute(
                  opened.moments.length > 0
                    ? { name: "results-gallery", projectId: opened.projectId }
                    : { name: "highlights" },
                );
                await refreshWorkspace();
              }}
            />
          ) : null}
          {route.name === "library" ? (
            <LibraryView
              projectId={project?.projectId ?? null}
              project={project}
              projectMedia={project?.media ?? []}
              previewOrigin={meta?.previewOrigin ?? ""}
              dataDir={meta?.dataDir ?? ""}
              initialFilter={route.filter}
              onRequestPreviewWindow={
                project
                  ? async (mediaId, startMs, prefetch) => {
                      const next = await requestPreviewWindow(
                        project.projectId,
                        mediaId,
                        startMs,
                        prefetch,
                      );
                      setProject(next);
                    }
                  : undefined
              }
              onOpenHighlight={async (itemId, version) => {
                const opened = await projectFromHighlight(itemId, version);
                setProject(opened);
                setRoute(
                  opened.moments.length > 0
                    ? { name: "results-gallery", projectId: opened.projectId }
                    : { name: "highlights" },
                );
                await refreshWorkspace();
              }}
              onOpenProject={(id) => void handleOpen(id)}
            />
          ) : null}
          {route.name === "placeholder" ? (
            <EmptyDestinationView id={route.id} />
          ) : null}
          {showStudioWorkspace ? (
            <EditClipView
              project={project}
              projects={projects}
              previewOrigin={meta?.previewOrigin ?? ""}
              dataDir={meta?.dataDir ?? ""}
              engineIdentity={meta?.engineIdentity ?? null}
              onOpen={(id) => void handleOpen(id)}
              onEdit={handleEdit}
              onRequestPreviewWindow={async (mediaId, startMs, prefetch) => {
                if (!project) return;
                setError(null);
                try {
                  const next = await requestPreviewWindow(
                    project.projectId,
                    mediaId,
                    startMs,
                    prefetch,
                  );
                  setProject(next);
                  await refreshWorkspace();
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err));
                  throw err;
                }
              }}
              onRequestPlaybackProxy={async (mediaId) => {
                if (!project) return;
                setError(null);
                try {
                  const next = await requestPlaybackProxy(project.projectId, mediaId);
                  setProject(next);
                  await refreshWorkspace();
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err));
                  throw err;
                }
              }}
              onFindAiHighlights={
                project && project.moments.length === 0
                  ? async () => {
                      const media = project.media[project.media.length - 1];
                      if (!media) {
                        throw new Error("No imported recording is available to analyze.");
                      }
                      const next = await startMediaAnalysis(project.projectId, media.mediaId);
                      setProject(next);
                      setRoute({
                        name: "new-project",
                        phase: "processing",
                        projectId: project.projectId,
                      });
                      await refreshWorkspace();
                    }
                  : undefined
              }
              onResumeAnalysis={
                project
                  ? async () => {
                      if (resumeInFlight.current) return;
                      resumeInFlight.current = true;
                      try {
                        const cancelled = project.jobs.find((job) =>
                          isCanonicalCheckpointJob(job),
                        );
                        if (!cancelled) {
                          throw new Error("No analysis checkpoint to resume.");
                        }
                        const next = await resumeJob(
                          project.projectId,
                          cancelled.jobId,
                        );
                        setProject(next);
                        setRoute({
                          name: "new-project",
                          phase: "processing",
                          projectId: project.projectId,
                        });
                        await refreshWorkspace();
                      } finally {
                        resumeInFlight.current = false;
                      }
                    }
                  : undefined
              }
              onExportAssembly={async (orientation, settings, previewOnly) => {
                if (!project) {
                  throw new Error("Open a project before generating.");
                }
                const next = await exportAssembly(
                  project.projectId,
                  orientation,
                  settings,
                  previewOnly,
                );
                await refreshOpenProject(project.projectId);
                await refreshWorkspace();
                return next;
              }}
              onImport={project ? handleImport : undefined}
              onBrowseFiles={() => handleNewProject("import")}
              onConnectObs={() => setRoute({ name: "capture" })}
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
              guardSnapshot={tippyGuard.snapshot}
              guardProfile={tippyGuard.profile}
              onGuardProfileChange={tippyGuard.setProfile}
              onGuardRefresh={() => void tippyGuard.refresh()}
              onSimulateEmergency={() => {
                void guardSimulateEmergency();
              }}
            />
          ) : null}
          {route.name === "new-project" ? (
            <NewProjectView
              phase={route.phase ?? "setup"}
              focus={route.focus}
              project={
                route.projectId && project?.projectId === route.projectId
                  ? project
                  : route.phase === "setup"
                    ? null
                    : project
              }
              jobs={jobs}
              error={error}
              guard={tippyGuard.snapshot}
              aiEnhancedAvailable={Boolean(meta?.flags.desktopVodIntelligence)}
              onImportPath={handleNewProjectImport}
              onBrowse={pickVideo}
              onContinueBackground={() => setRoute({ name: "projects" })}
              onCancelActive={async () => {
                if (!project) return;
                const active = project.jobs.find((job) => isJobActive(job.state) || job.state === "paused" || job.state === "failed");
                if (!active) return;
                const next = await cancelJob(project.projectId, active.jobId);
                setProject(next);
                await refreshWorkspace();
              }}
              onPauseActive={async () => {
                if (!project) return;
                const active = project.jobs.find((job) => isJobActive(job.state));
                if (!active) return;
                const next = await pauseJob(project.projectId, active.jobId);
                setProject(next);
                await refreshWorkspace();
              }}
              onResumeActive={async () => {
                if (!project || resumeInFlight.current) return;
                resumeInFlight.current = true;
                try {
                  const paused = project.jobs.filter((job) => job.state === "paused");
                  const cancelledCanonical = project.jobs.filter((job) =>
                    isCanonicalCheckpointJob(job),
                  );
                  const target = paused[0] ?? cancelledCanonical[0];
                  if (!target) return;
                  // Resume one job only; pipeline deps unlock the rest. Same job id (no duplicate).
                  const next = await resumeJob(project.projectId, target.jobId);
                  setProject(next);
                  setRoute({
                    name: "new-project",
                    phase: "processing",
                    projectId: project.projectId,
                  });
                  await refreshWorkspace();
                } finally {
                  resumeInFlight.current = false;
                }
              }}
              onRetryFailed={async () => {
                if (!project) return;
                const failed = project.jobs.find((job) => job.state === "failed");
                if (!failed) return;
                const next = await retryJob(project.projectId, failed.jobId);
                setProject(next);
                await refreshWorkspace();
              }}
              onOpenHighlights={() => {
                if (project?.moments.length) {
                  setRoute({ name: "results-gallery", projectId: project.projectId });
                  return;
                }
                setRoute({ name: "highlights" });
              }}
              onFindAiHighlights={async () => {
                if (!project) return;
                const media = project.media[project.media.length - 1];
                if (!media) {
                  throw new Error("No imported recording is available to analyze.");
                }
                const next = await startMediaAnalysis(project.projectId, media.mediaId);
                setProject(next);
                setRoute({
                  name: "new-project",
                  phase: "processing",
                  projectId: project.projectId,
                });
                await refreshWorkspace();
              }}
              onOpenProject={() => {
                if (!project) return;
                setRoute(
                  project.moments.length > 0
                    ? { name: "results-gallery", projectId: project.projectId }
                    : { name: "home" },
                );
              }}
              onOpenLibrary={() => setRoute({ name: "library", filter: "all" })}
              onOpenApprovals={() => setRoute({ name: "review" })}
              onConnectObs={() => setRoute({ name: "capture" })}
              onSelectProject={(projectId) => void openProcessingProject(projectId, "processing")}
            />
          ) : null}
          {(route.name === "results-gallery" || route.name === "highlights") &&
          project &&
          project.moments.length > 0 ? (
            <ResultsGalleryView
              project={project}
              previewOrigin={meta?.previewOrigin ?? ""}
              dataDir={meta?.dataDir ?? ""}
              engineIdentity={meta?.engineIdentity ?? null}
              onRequestPreviewWindow={async (mediaId, startMs, prefetch) => {
                const next = await requestPreviewWindow(
                  project.projectId,
                  mediaId,
                  startMs,
                  prefetch,
                );
                setProject(next);
                await refreshWorkspace();
              }}
              onExportAssembly={async (orientation, settings, previewOnly) => {
                const next = await exportAssembly(
                  project.projectId,
                  orientation,
                  settings,
                  previewOnly,
                );
                await refreshOpenProject(project.projectId);
                await refreshWorkspace();
                return next;
              }}
            />
          ) : null}
          {(route.name === "results-gallery" || route.name === "highlights") &&
          !(project && project.moments.length > 0) ? (
            <HighlightsEmptyView
              onNewProject={() => handleNewProject()}
              onOpenProjects={() => setRoute({ name: "projects" })}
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
              engineIdentity={meta?.engineIdentity ?? null}
              seekToken={seek?.token ?? 0}
              seekMs={seek?.ms ?? null}
              onSeek={requestSeek}
              onImport={handleImport}
              onAnalyze={async (mediaId) => {
                if (!project) return;
                setError(null);
                try {
                  const next = await startMediaAnalysis(project.projectId, mediaId);
                  setProject(next);
                  await refreshWorkspace();
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err));
                }
              }}
              onRequestPreviewWindow={async (mediaId, startMs, prefetch) => {
                if (!project) return;
                setError(null);
                try {
                  const next = await requestPreviewWindow(
                    project.projectId,
                    mediaId,
                    startMs,
                    prefetch,
                  );
                  setProject(next);
                  await refreshWorkspace();
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err));
                  throw err;
                }
              }}
              onRequestPlaybackProxy={async (mediaId) => {
                if (!project) return;
                setError(null);
                try {
                  const next = await requestPlaybackProxy(project.projectId, mediaId);
                  setProject(next);
                  await refreshWorkspace();
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err));
                  throw err;
                }
              }}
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
                const next = await exportAssembly(
                  project.projectId,
                  orientation,
                  settings,
                  previewOnly,
                );
                await refreshOpenProject(project.projectId);
                await refreshWorkspace();
                return next;
              }}
            />
          ) : null}
        </main>
      </div>
      {tippyGuard.emergency ? (
        <EmergencyPausePopup
          state={tippyGuard.emergency}
          onResumeSafeMode={() => tippyGuard.resumeSafeMode()}
          onKeepPaused={() => tippyGuard.dismissEmergency()}
          onViewDiagnostics={() => {
            tippyGuard.dismissEmergency();
            setRoute({ name: "settings" });
          }}
        />
      ) : null}
      {showOnboarding ? <OnboardingOverlay onDone={finishOnboarding} /> : null}
    </>
  );
}
