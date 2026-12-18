import { FormEvent, useEffect, useMemo, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";

import { TippyMascot } from "../components/TippyMascot";
import {
  IconCapture,
  IconChat,
  IconProjects,
  IconReview,
  IconShield,
  IconSparkles,
  IconUpload,
} from "../components/Icons";
import { listLibrary } from "../api";
import { formatDuration, formatWhen, jobPhase, phaseLabel } from "../lib/format";
import { applyCanonicalMediaContract } from "../lib/highlightDedupe";
import { isJobActive } from "../lib/processingStages";
import { OBS_CONNECTED_KEY } from "../lib/obsHomeStatus";
import type { TippyGuardSnapshot } from "../lib/tippyGuard";
import type { JobListItem, LibraryItem, ProjectCard } from "../types";

interface HomeViewProps {
  projects: ProjectCard[];
  jobs: JobListItem[];
  guard?: TippyGuardSnapshot | null;
  onOpen: (projectId: string) => void;
  onOpenProjects: () => void;
  onOpenApprovals: () => void;
  onOpenStreamReady: () => void;
  onOpenHighlights: () => void;
  onAskTippy: () => void;
  onNewProject: () => void;
  onImportVideo: () => void;
  onConnectObs: () => void;
  onOpenGuard: () => void;
  onViewProgress: (projectId: string) => void;
  onFindHighlights?: () => void;
}

function pendingApprovals(items: LibraryItem[]): LibraryItem[] {
  return applyCanonicalMediaContract(
    items.filter(
      (item) =>
        item.encounter &&
        !item.trashedAt &&
        !item.missing &&
        !item.encounterDecision &&
        item.encounter.outcome !== "false-positive",
    ),
  );
}

function highlightCount(items: LibraryItem[]): number {
  return applyCanonicalMediaContract(
    items.filter((item) => item.encounter && !item.trashedAt && !item.missing),
  ).length;
}

function projectStatus(
  project: ProjectCard,
  jobs: JobListItem[],
): { label: string; highlights: number } {
  const projectJobs = jobs.filter((job) => job.projectId === project.projectId);
  const active = projectJobs.find((job) => isJobActive(job.state) || job.state === "paused");
  if (project.error) return { label: "Needs attention", highlights: 0 };
  if (active) {
    const phase = phaseLabel(jobPhase(active.state));
    const pct =
      typeof active.progress === "number"
        ? ` · ${Math.round(Math.min(1, Math.max(0, active.progress)) * 100)}%`
        : "";
    return { label: `${phase}${pct}`, highlights: 0 };
  }
  return { label: "Ready", highlights: 0 };
}

function approvalDuration(item: LibraryItem): string {
  const enc = item.encounter;
  if (!enc) return "";
  const ms = Math.max(0, (enc.endSec - enc.startSec) * 1000);
  return formatDuration(ms);
}

function reviewStatusLabel(item: LibraryItem): string {
  if (item.encounterDecision?.decision === "approved") return "Approved";
  if (item.encounterDecision?.decision === "rejected") return "Rejected";
  if (item.encounter?.outcome === "needs-review") return "Needs review";
  if (item.encounter?.outcome === "recommended") return "Ready for review";
  return "Awaiting review";
}

function uniqueHighlightsForProject(
  items: LibraryItem[],
  projectId: string,
): number {
  return applyCanonicalMediaContract(
    items.filter(
      (item) =>
        item.projectId === projectId &&
        item.encounter &&
        !item.trashedAt &&
        !item.missing,
    ),
  ).length;
}

export function HomeView({
  projects,
  jobs,
  guard = null,
  onOpen,
  onOpenProjects,
  onOpenApprovals,
  onOpenStreamReady,
  onOpenHighlights,
  onAskTippy,
  onNewProject,
  onImportVideo,
  onConnectObs,
  onOpenGuard,
  onViewProgress,
  onFindHighlights,
}: HomeViewProps) {
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [obsConnected, setObsConnected] = useState(false);
  const recentProjects = useMemo(
    () =>
      [...projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6),
    [projects],
  );
  const awaiting = useMemo(() => pendingApprovals(libraryItems).slice(0, 6), [libraryItems]);
  const highlightsTotal = useMemo(() => highlightCount(libraryItems), [libraryItems]);
  const awaitingTotal = useMemo(() => pendingApprovals(libraryItems).length, [libraryItems]);
  const projectNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const project of projects) map.set(project.projectId, project.name);
    return map;
  }, [projects]);
  const guardVerified = Boolean(guard?.backendGuardActive);
  const guardLine = !guard
    ? "Protection status unavailable"
    : guardVerified
      ? "Tippy Guard is protecting this PC"
      : "Protection not verified — open Settings";

  useEffect(() => {
    let active = true;
    void listLibrary()
      .then((catalog) => {
        if (active) setLibraryItems(catalog.items ?? []);
      })
      .catch(() => {
        if (active) setLibraryItems([]);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const read = () => setObsConnected(localStorage.getItem(OBS_CONNECTED_KEY) === "1");
    read();
    const onStorage = (event: StorageEvent) => {
      if (event.key === OBS_CONNECTED_KEY) read();
    };
    window.addEventListener("storage", onStorage);
    const timer = window.setInterval(read, 4000);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.clearInterval(timer);
    };
  }, []);

  return (
    <section className="home-official" data-testid="home-board">
      <header className="home-welcome">
        <div>
          <h1>Welcome to Tippy Studio</h1>
          <p className="lede">Create more. Grow smarter.</p>
        </div>
        <div className="home-welcome-mascot" aria-hidden="true">
          <TippyMascot mood="idle" size="hero" variant="body" />
        </div>
      </header>

      <section className="home-action-cards" aria-label="Start creating">
        <button
          type="button"
          className="home-feature-card tone-import"
          data-testid="home-import-video"
          onClick={onImportVideo}
        >
          <span className="home-feature-icon" aria-hidden="true">
            <IconUpload />
          </span>
          <strong>Import Video</strong>
          <span className="home-feature-sub">
            Turn your recordings into shareable highlights.
          </span>
          <em>Get Started</em>
        </button>
        {onFindHighlights ? (
          <button
            type="button"
            className="home-feature-card tone-ai"
            data-testid="home-find-highlights"
            onClick={onFindHighlights}
          >
            <span className="home-feature-icon" aria-hidden="true">
              <IconSparkles />
            </span>
            <strong>Find Highlights</strong>
            <span className="home-feature-sub">
              Analyze the open recording and open playable clips.
            </span>
            <em>Start analysis</em>
          </button>
        ) : null}
        <button
          type="button"
          className="home-feature-card tone-obs"
          data-testid="home-connect-obs"
          onClick={onConnectObs}
        >
          <span className="home-feature-icon" aria-hidden="true">
            <IconCapture />
          </span>
          <strong>{obsConnected ? "OBS Connected" : "Connect OBS"}</strong>
          <span className="home-feature-sub">
            {obsConnected
              ? "Verified connection — open StreamReady when you are ready."
              : "Capture and create content from your streams."}
          </span>
          <em>{obsConnected ? "Open StreamReady" : "Connect OBS"}</em>
        </button>
      </section>

      <section className="home-count-row" aria-label="Creator overview">
        <button type="button" className="home-count-card accent-projects" onClick={onOpenProjects}>
          <span className="home-count-icon" aria-hidden="true">
            <IconProjects />
          </span>
          <span className="section-label">Projects</span>
          <strong>{projects.length}</strong>
        </button>
        <button type="button" className="home-count-card accent-highlights" onClick={onOpenHighlights}>
          <span className="home-count-icon" aria-hidden="true">
            <IconSparkles />
          </span>
          <span className="section-label">Highlights</span>
          <strong>{highlightsTotal}</strong>
        </button>
        <button type="button" className="home-count-card accent-review" onClick={onOpenApprovals}>
          <span className="home-count-icon" aria-hidden="true">
            <IconReview />
          </span>
          <span className="section-label">Awaiting Review</span>
          <strong>{awaitingTotal}</strong>
        </button>
      </section>

      <div className="home-premium-grid">
        <section className="panel home-section home-section-compact">
          <div className="home-section-head">
            <h2>Recent Projects</h2>
            <button type="button" className="text-button" onClick={onOpenProjects}>
              View All
            </button>
          </div>
          {recentProjects.length === 0 ? (
            <div className="home-empty home-empty-compact" data-testid="home-empty-projects">
              <span className="home-empty-art" aria-hidden="true">
                <IconProjects />
              </span>
              <strong>Create your first project</strong>
              <p>Import a recording and let Tippy find your best moments.</p>
              <button type="button" className="primary" onClick={onNewProject}>
                New Project
              </button>
            </div>
          ) : (
            <ul className="home-project-grid">
              {recentProjects.map((project) => {
                const status = projectStatus(project, jobs);
                const highlightHits = uniqueHighlightsForProject(
                  libraryItems,
                  project.projectId,
                );
                return (
                  <li key={project.projectId}>
                    <button
                      type="button"
                      className="home-project-tile"
                      onClick={() => {
                        const active = jobs.find(
                          (job) =>
                            job.projectId === project.projectId &&
                            (isJobActive(job.state) || job.state === "paused"),
                        );
                        if (active) onViewProgress(project.projectId);
                        else onOpen(project.projectId);
                      }}
                    >
                      <span className="home-project-thumb" aria-hidden="true" />
                      <strong>{project.name}</strong>
                      <span>
                        {formatWhen(project.updatedAt)} · {status.label}
                        {highlightHits > 0
                          ? ` · ${highlightHits} highlight${highlightHits === 1 ? "" : "s"}`
                          : ""}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="panel home-section home-section-compact">
          <div className="home-section-head">
            <h2>Ready for Approval</h2>
            <button type="button" className="text-button" onClick={onOpenApprovals}>
              View All
            </button>
          </div>
          {awaiting.length === 0 ? (
            <div className="home-empty home-empty-compact" data-testid="home-empty-approvals">
              <span className="home-empty-art mint" aria-hidden="true">
                <IconReview />
              </span>
              <strong>You&apos;re all caught up.</strong>
              <p>New highlights will appear here when they&apos;re ready for review.</p>
            </div>
          ) : (
            <ul className="home-approval-grid">
              {awaiting.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="home-approval-tile"
                    onClick={onOpenApprovals}
                  >
                    {item.thumbnailPath ? (
                      <img
                        src={convertFileSrc(item.thumbnailPath)}
                        alt=""
                        loading="lazy"
                        decoding="async"
                      />
                    ) : (
                      <span className="home-approval-fallback" aria-hidden="true" />
                    )}
                    <strong>{item.title || item.encounter?.title || "Highlight"}</strong>
                    <span>
                      {[
                        approvalDuration(item),
                        item.projectId
                          ? projectNameById.get(item.projectId) ?? null
                          : null,
                        reviewStatusLabel(item),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="home-section home-quick-section" aria-label="Quick actions">
        <div className="home-section-head">
          <h2>Quick Actions</h2>
        </div>
        <div className="home-quick-actions">
          <button type="button" className="home-quick-card tone-capture" onClick={onOpenStreamReady}>
            <span className="home-quick-icon" aria-hidden="true">
              <IconCapture />
            </span>
            <strong>StreamReady</strong>
            <span>Prepare your stream</span>
          </button>
          <button type="button" className="home-quick-card tone-ai" onClick={onOpenHighlights}>
            <span className="home-quick-icon" aria-hidden="true">
              <IconSparkles />
            </span>
            <strong>Highlights</strong>
            <span>Watch playable clips</span>
          </button>
          <button type="button" className="home-quick-card tone-mint" onClick={onOpenApprovals}>
            <span className="home-quick-icon" aria-hidden="true">
              <IconReview />
            </span>
            <strong>Approvals</strong>
            <span>Review your content</span>
          </button>
          <button type="button" className="home-quick-card tone-violet" onClick={onAskTippy}>
            <span className="home-quick-icon" aria-hidden="true">
              <IconChat />
            </span>
            <strong>Ask Tippy</strong>
            <span>Get creative assistance</span>
          </button>
        </div>
      </section>

      <section className="panel home-guard-card" data-testid="home-protection">
        <div className="home-guard-copy">
          <span className="home-guard-icon" aria-hidden="true">
            <IconShield />
          </span>
          <div>
            <p className="section-label">Protection</p>
            <strong>{guardLine}</strong>
            <p className="lede">
              {guardVerified
                ? "Verified protection stays on while you create."
                : guard?.criticalPressure
                  ? "Tippy paused intensive work to protect this PC."
                  : "Open Settings to review Tippy Guard."}
            </p>
          </div>
        </div>
        <button type="button" className="ghost" onClick={onOpenGuard}>
          System Health
        </button>
      </section>
    </section>
  );
}

export function CreateCard({
  onCreate,
}: {
  onCreate: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (isSaving) return;
    const trimmed = name.trim();
    if (!trimmed) {
      await onCreate("");
      return;
    }
    setIsSaving(true);
    try {
      await onCreate(trimmed);
      setName("");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <form className="panel home-focus" onSubmit={(event) => void submit(event)}>
      <p className="section-label">Projects</p>
      <p className="focus-title">New project name</p>
      <label htmlFor="project-name" className="focus-label">
        Name
      </label>
      <input
        id="project-name"
        data-testid="new-project-name"
        value={name}
        placeholder="Project name"
        maxLength={80}
        onChange={(event) => setName(event.target.value)}
      />
      <button
        type="button"
        className="primary"
        data-testid="create-project"
        disabled={isSaving}
        onClick={(event) => void submit(event)}
      >
        Create project
      </button>
    </form>
  );
}

export function ProjectList({
  projects,
  onOpen,
}: {
  projects: ProjectCard[];
  onOpen: (projectId: string) => void;
}) {
  return (
    <div className="project-list">
      <div className="recent-head">
        <p className="section-label">Projects</p>
        <span className="recent-count">
          {projects.length === 0
            ? "0 projects"
            : `${projects.length} project${projects.length === 1 ? "" : "s"}`}
        </span>
      </div>
      {projects.length === 0 ? (
        <p className="empty">No projects yet.</p>
      ) : (
        <ul className="recent-list">
          {projects.map((project) => (
            <li key={project.projectId}>
              <button
                type="button"
                className="project-card"
                onClick={() => onOpen(project.projectId)}
              >
                <span className="project-mark" aria-hidden="true" />
                <strong>{project.name}</strong>
                <span>
                  {project.error
                    ? project.error
                    : `${project.mediaCount} video${project.mediaCount === 1 ? "" : "s"}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
