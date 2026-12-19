import { convertFileSrc } from "@tauri-apps/api/core";
import { FormEvent, useEffect, useMemo, useState } from "react";

import { ClipStillThumb } from "../components/ClipStillThumb";
import { TippyMascot } from "../components/TippyMascot";
import { IconSparkles, IconUpload } from "../components/Icons";
import { listLibrary } from "../api";
import { creatorSafeCreatorMessage } from "../lib/enginePin";
import {
  creatorClipTitle,
  creatorProjectName,
  homeHighlightCounts,
  homeHighlightCountsFromProject,
  projectThumbnailPath,
  recentHomeClips,
  visibleCreatorProjects,
} from "../lib/creatorProjects";
import { formatWhen } from "../lib/format";
import { pathWithinDataDir } from "../lib/mediaPlaybackUrl";
import {
  GALLERY_PREVIEW_RETRY_LIMIT,
  gallerySeekCandidatesSec,
  galleryStillNeedsCapture,
  galleryThumbnailCacheKey,
  readCachedGalleryStill,
} from "../lib/galleryThumbnails";
import {
  isJobActive,
  summarizeProjectJobs,
  type ProjectProcessingSummary,
} from "../lib/processingStages";
import {
  defaultGalleryComposition,
  galleryAssemblyLayout,
  galleryCardsFromProject,
  pruneGalleryDecisions,
  readGalleryState,
  resolveGalleryPlayback,
} from "../lib/resultsGallery";
import type {
  AssemblyLayout,
  JobListItem,
  LibraryItem,
  MediaAsset,
  Project,
  ProjectCard,
} from "../types";
import type { GalleryCard } from "../lib/resultsGallery";

function homeProjectStatus(
  project: ProjectCard,
  summary: ProjectProcessingSummary,
): string {
  if (project.error) {
    return "Needs attention";
  }
  if (
    summary.tone === "failed" ||
    summary.tone === "cancelled" ||
    summary.tone === "blocked"
  ) {
    return summary.statusLabel;
  }
  if (summary.tone === "complete") {
    return "Ready to review";
  }
  if (summary.active || summary.tone === "paused" || summary.tone === "recovery") {
    return `${summary.statusLabel}${
      summary.percent == null ? "" : ` · ${summary.percent}%`
    }`;
  }
  return "Ready";
}

interface HomeViewProps {
  projects: ProjectCard[];
  jobs: JobListItem[];
  project?: Project | null;
  previewOrigin?: string;
  dataDir?: string;
  onRequestPreviewWindow?: (
    mediaId: string,
    startMs?: number,
    prefetch?: boolean,
  ) => Promise<void>;
  onOpen: (projectId: string) => void;
  onOpenProjects: () => void;
  onOpenHighlights: () => void;
  onNewProject: () => void;
  onImportVideo: () => void;
  onViewProgress: (projectId: string) => void;
}

export function HomeView({
  projects,
  jobs,
  project = null,
  previewOrigin = "",
  dataDir = "",
  onRequestPreviewWindow,
  onOpen,
  onOpenProjects,
  onOpenHighlights,
  onImportVideo,
  onViewProgress,
}: HomeViewProps) {
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const creatorProjects = useMemo(
    () => visibleCreatorProjects(projects),
    [projects],
  );
  const recentProjects = useMemo(
    () =>
      [...creatorProjects]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 6),
    [creatorProjects],
  );
  const galleryCards = useMemo(
    () =>
      project && project.moments.length > 0
        ? galleryCardsFromProject(
            project,
            pruneGalleryDecisions(readGalleryState(project.projectId), project.moments),
          )
        : [],
    [project],
  );
  const counts = useMemo(
    () =>
      project && project.moments.length > 0
        ? homeHighlightCountsFromProject(project)
        : homeHighlightCounts(libraryItems),
    [libraryItems, project],
  );
  const recentGalleryClips = useMemo(
    () => galleryCards.filter((card) => card.queue === "recommended").slice(0, 6),
    [galleryCards],
  );
  const recentClips = useMemo(() => recentHomeClips(libraryItems), [libraryItems]);
  const media = project?.media[0] ?? null;

  useEffect(() => {
    let active = true;
    void listLibrary()
      .then((catalog) => {
        if (active) {
          setLibraryItems(catalog.items ?? []);
          setLibraryError(null);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setLibraryItems([]);
          setLibraryError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <section className="home-official" data-testid="home-board">
      <header className="home-welcome">
        <div>
          <h1>Welcome to Tippy Studio</h1>
          <p className="lede">Add a recording, then watch playable highlights.</p>
        </div>
        <div className="home-welcome-mascot" aria-hidden="true">
          <TippyMascot mood="idle" size="hero" variant="body" />
        </div>
      </header>

      {libraryError ? (
        <p className="banner" data-testid="home-error">
          {creatorSafeCreatorMessage(libraryError)}
        </p>
      ) : null}

      <section className="home-action-cards home-action-primary" aria-label="Add content">
        <button
          type="button"
          className="home-feature-card tone-import"
          data-testid="home-import-video"
          onClick={onImportVideo}
        >
          <span className="home-feature-icon" aria-hidden="true">
            <IconUpload />
          </span>
          <strong>Add content</strong>
          <span className="home-feature-sub">
            Import a recording. Tippy finds highlights in the background.
          </span>
        </button>
      </section>

      <section className="home-count-row home-count-compact" aria-label="Creator overview">
        <button type="button" className="home-count-card accent-highlights" onClick={onOpenHighlights}>
          <span className="home-count-icon" aria-hidden="true">
            <IconSparkles />
          </span>
          <span className="section-label">Recommended</span>
          <strong data-testid="home-recommended-count">{counts.recommended}</strong>
        </button>
        <button type="button" className="home-count-card accent-projects" onClick={onOpenHighlights}>
          <span className="section-label">Needs Review</span>
          <strong data-testid="home-review-count">{counts.needsReview}</strong>
        </button>
      </section>

      <section className="panel home-section home-section-compact">
        <div className="home-section-head">
          <h2>Recent Projects</h2>
          <button type="button" className="text-button" onClick={onOpenProjects}>
            View All
          </button>
        </div>
        {recentProjects.length === 0 ? (
          <div className="home-empty home-empty-compact" data-testid="home-empty-projects">
            <strong>Add your first recording</strong>
            <p>Import a recording and let Tippy find your best moments.</p>
            <button type="button" className="primary" onClick={onImportVideo}>
              Add content
            </button>
          </div>
        ) : (
          <ul className="home-project-grid">
            {recentProjects.map((project) => {
              const summary = summarizeProjectJobs(
                project.projectId,
                project.name,
                project.name,
                jobs,
              );
              const thumb = projectThumbnailPath(project.projectId, libraryItems);
              const status = homeProjectStatus(project, summary);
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
                    <span className="home-project-thumb" aria-hidden="true">
                      {thumb ? <img src={convertFileSrc(thumb)} alt="" /> : null}
                    </span>
                    <strong>{creatorProjectName(project, libraryItems)}</strong>
                    <span>
                      {formatWhen(project.updatedAt)} · {status}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {recentGalleryClips.length > 0 || recentClips.length > 0 ? (
        <HomeRecentClips
          galleryCards={recentGalleryClips}
          libraryClips={recentClips}
          libraryItems={libraryItems}
          project={project}
          media={media}
          previewOrigin={previewOrigin}
          dataDir={dataDir}
          onRequestPreviewWindow={onRequestPreviewWindow}
          onOpenHighlights={onOpenHighlights}
        />
      ) : null}
    </section>
  );
}

function HomeRecentClips({
  galleryCards,
  libraryClips,
  libraryItems,
  project,
  media,
  previewOrigin,
  dataDir,
  onRequestPreviewWindow,
  onOpenHighlights,
}: {
  galleryCards: GalleryCard[];
  libraryClips: LibraryItem[];
  libraryItems: LibraryItem[];
  project: Project | null;
  media: MediaAsset | null;
  previewOrigin: string;
  dataDir: string;
  onRequestPreviewWindow?: (
    mediaId: string,
    startMs?: number,
    prefetch?: boolean,
  ) => Promise<void>;
  onOpenHighlights: () => void;
}) {
  const [capturedIds, setCapturedIds] = useState<string[]>([]);
  const [failedIds, setFailedIds] = useState<string[]>([]);
  const [previewRetry, setPreviewRetry] = useState(0);
  const captureCard =
    galleryCards.find((card) => {
      if (capturedIds.includes(card.momentId) || failedIds.includes(card.momentId)) {
        return false;
      }
      const layout = galleryAssemblyLayout(card.edit, media, "vertical");
      const cached = readCachedGalleryStill(
        galleryThumbnailCacheKey({
          projectId: project?.projectId ?? "home",
          momentId: card.momentId,
          aspect: "vertical",
          startMs: card.startMs,
          endMs: card.endMs,
          layout: layout.layout,
          facecam: layout.facecam,
        }),
      );
      return galleryStillNeedsCapture({
        aspect: "vertical",
        cachedStill: cached,
        momentPreviewPath: card.thumbnailPath,
        mediaThumbnailPath:
          media?.thumbnailPath ??
          libraryItems.find((item) => item.kind === "original")?.thumbnailPath ??
          null,
      });
    }) ?? null;
  useEffect(() => {
    setPreviewRetry(0);
  }, [captureCard?.momentId]);
  const playback =
    media && captureCard
      ? resolveGalleryPlayback({
          media,
          startMs: captureCard.startMs,
          endMs: captureCard.endMs,
          previewOrigin,
          dataDir,
        })
      : null;

  useEffect(() => {
    if (
      !captureCard ||
      !media ||
      !onRequestPreviewWindow ||
      !playback?.needsPreviewWindow
    ) {
      return;
    }
    if (previewRetry >= GALLERY_PREVIEW_RETRY_LIMIT) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void onRequestPreviewWindow(media.mediaId, captureCard.startMs, true).finally(
        () => {
          if (!cancelled) {
            setPreviewRetry((current) => current + 1);
          }
        },
      );
    }, previewRetry === 0 ? 0 : 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    captureCard,
    media,
    onRequestPreviewWindow,
    playback?.needsPreviewWindow,
    previewRetry,
  ]);

  useEffect(() => {
    if (
      !captureCard ||
      !playback?.needsPreviewWindow ||
      previewRetry < GALLERY_PREVIEW_RETRY_LIMIT
    ) {
      return;
    }
    setFailedIds((current) =>
      current.includes(captureCard.momentId)
        ? current
        : [...current, captureCard.momentId],
    );
  }, [captureCard, playback?.needsPreviewWindow, previewRetry]);

  const sharedStill =
    media?.thumbnailPath ??
    libraryItems.find((item) => item.kind === "original")?.thumbnailPath ??
    null;

  return (
    <section className="panel home-section home-section-compact" data-testid="home-recent-clips">
      <div className="home-section-head">
        <h2>Recent clips</h2>
        <button type="button" className="text-button" onClick={onOpenHighlights}>
          Highlights
        </button>
      </div>
      <ul className="home-project-grid">
        {galleryCards.length > 0
          ? galleryCards.map((card) => {
              const layout = galleryAssemblyLayout(card.edit, media, "vertical");
              const cardPlayback =
                media
                  ? resolveGalleryPlayback({
                      media,
                      startMs: card.startMs,
                      endMs: card.endMs,
                      previewOrigin,
                      dataDir,
                    })
                  : null;
              return (
                <li key={card.momentId}>
                  <button
                    type="button"
                    className="home-project-tile"
                    onClick={onOpenHighlights}
                  >
                    <span className="home-project-thumb home-clip-thumb" aria-hidden="true">
                      <ClipStillThumb
                        stillPath={card.thumbnailPath}
                        sharedStillPath={sharedStill}
                        captureSrc={
                          cardPlayback &&
                          !cardPlayback.needsPreviewWindow &&
                          pathWithinDataDir(dataDir, cardPlayback.sourcePath)
                            ? cardPlayback.src
                            : ""
                        }
                        seekSecs={
                          cardPlayback
                            ? gallerySeekCandidatesSec(
                                cardPlayback.range.startSec,
                                cardPlayback.range.endSec,
                              )
                            : []
                        }
                        rangeStartSec={cardPlayback?.range.startSec}
                        rangeEndSec={cardPlayback?.range.endSec}
                        layout={layout}
                        cacheKey={galleryThumbnailCacheKey({
                          projectId: project?.projectId ?? "home",
                          momentId: card.momentId,
                          aspect: "vertical",
                          startMs: card.startMs,
                          endMs: card.endMs,
                          layout: layout.layout,
                          facecam: layout.facecam,
                        })}
                        capture={captureCard?.momentId === card.momentId}
                        unavailable={failedIds.includes(card.momentId)}
                        onReady={() =>
                          setCapturedIds((current) =>
                            current.includes(card.momentId)
                              ? current
                              : [...current, card.momentId],
                          )
                        }
                        onFailed={() =>
                          setFailedIds((current) =>
                            current.includes(card.momentId)
                              ? current
                              : [...current, card.momentId],
                          )
                        }
                        testId={`home-clip-thumb-${card.momentId}`}
                      />
                    </span>
                    <strong>{card.title}</strong>
                    <span>Recommended</span>
                  </button>
                </li>
              );
            })
          : libraryClips.map((clip) => {
              const startMs = Math.round((clip.encounter?.startSec ?? 0) * 1000);
              const layout: AssemblyLayout = defaultGalleryComposition(null);
              return (
                <li key={clip.id}>
                  <button
                    type="button"
                    className="home-project-tile"
                    onClick={onOpenHighlights}
                  >
                    <span className="home-project-thumb home-clip-thumb" aria-hidden="true">
                      <ClipStillThumb
                        stillPath={clip.thumbnailPath ?? null}
                        sharedStillPath={sharedStill}
                        layout={layout}
                        cacheKey={`home-library:${clip.id}`}
                        capture={false}
                        testId={`home-clip-thumb-${clip.id}`}
                      />
                    </span>
                    <strong>
                      {creatorClipTitle({
                        title: clip.encounter?.title || clip.title,
                        description: clip.encounter?.description,
                        explanation: clip.encounter?.reason,
                        startMs,
                      })}
                    </strong>
                    <span>Recommended</span>
                  </button>
                </li>
              );
            })}
      </ul>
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
