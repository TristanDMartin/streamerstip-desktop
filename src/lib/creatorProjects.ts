import type { LibraryItem, Project, ProjectCard } from "../types";
import { applyCanonicalMediaContract } from "./highlightDedupe";
import { creatorClipTitle } from "./highlightClassification";
import type { RangeEvidenceMap } from "./highlightIdentity";
import {
  galleryCardsFromProject,
  readGalleryState,
} from "./resultsGallery";

export { creatorClipTitle, isCreatorClipTitle } from "./highlightClassification";

const ENCOUNTER_PROJECT_NAME = /^encounter at\s+\d+(?:\.\d+)?s$/i;

export function isHighlightPreviewProject(name: string): boolean {
  return ENCOUNTER_PROJECT_NAME.test(name.trim());
}

export function creatorProjectName(
  project: Pick<ProjectCard, "name">,
  libraryItems: LibraryItem[] = [],
): string {
  if (!isHighlightPreviewProject(project.name)) {
    return project.name;
  }
  const original = libraryItems.find(
    (item) => item.kind === "original" && !item.trashedAt && item.title.trim(),
  );
  if (original?.title) {
    return original.title.replace(/\.[^.]+$/, "");
  }
  return "Recording";
}

export function visibleCreatorProjects(
  projects: ProjectCard[],
): ProjectCard[] {
  return projects.filter((project) => !isHighlightPreviewProject(project.name));
}

export function projectThumbnailPath(
  projectId: string,
  libraryItems: LibraryItem[],
): string | null {
  const owned = libraryItems.filter(
    (item) => item.projectId === projectId && !item.trashedAt && !item.missing,
  );
  const withThumb = owned.find((item) => item.thumbnailPath?.trim());
  return withThumb?.thumbnailPath?.trim() || null;
}

export interface HomeHighlightCounts {
  recommended: number;
  needsReview: number;
  uniqueMoments: number;
}

export function homeHighlightCounts(items: LibraryItem[]): HomeHighlightCounts {
  const unique = applyCanonicalMediaContract(
    items.filter((item) => item.encounter && !item.trashedAt && !item.missing),
  ).filter((item) => item.encounter);
  const recommended = unique.filter(
    (item) => item.encounter?.outcome === "recommended",
  ).length;
  const needsReview = unique.filter(
    (item) => item.encounter?.outcome === "needs-review",
  ).length;
  return {
    recommended,
    needsReview,
    uniqueMoments: unique.length,
  };
}

export function homeHighlightCountsFromProject(
  project: Project,
  rangeEvidence?: RangeEvidenceMap,
): HomeHighlightCounts {
  const cards = galleryCardsFromProject(
    project,
    readGalleryState(project.projectId),
    rangeEvidence,
  );
  const recommended = cards.filter((card) => card.queue === "recommended").length;
  const needsReview = cards.filter((card) => card.queue === "needs-review").length;
  return {
    recommended,
    needsReview,
    uniqueMoments: cards.length,
  };
}

export function libraryCreatorTitle(
  item: LibraryItem,
  items: LibraryItem[] = [],
): string {
  const parentId = item.encounterId?.trim() ?? "";
  const encounterItem = item.encounter
    ? item
    : items.find((row) => {
        const encounterId = row.encounter?.id?.trim() ?? "";
        return (
          Boolean(encounterId) &&
          (encounterId === parentId || row.id === `encounter:${parentId}`)
        );
      }) ?? null;
  const encounter = encounterItem?.encounter;
  if (!encounterItem || !encounter) {
    return item.title;
  }
  return creatorClipTitle({
    title: encounter.title || encounterItem.title,
    description: encounter.description,
    explanation: encounter.reason,
    startMs: Math.round(encounter.startSec * 1000),
  });
}

export function recentHomeClips(
  items: LibraryItem[],
  limit = 6,
): LibraryItem[] {
  return applyCanonicalMediaContract(
    items.filter((item) => item.encounter && !item.trashedAt && !item.missing),
  )
    .filter((item) => item.encounter?.outcome === "recommended")
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    .slice(0, limit);
}
