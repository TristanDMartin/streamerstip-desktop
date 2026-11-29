export type NavRouteTarget =
  | { kind: "home" }
  | { kind: "projects" }
  | { kind: "capture" }
  | { kind: "library"; filter: LibraryNavFilter }
  | { kind: "placeholder"; id: PlaceholderDestinationId };

export type LibraryNavFilter =
  | "all"
  | "favorites"
  | "trash"
  | "horizontal"
  | "vertical"
  | "square"
  | "folders";

export type PlaceholderDestinationId =
  | "review"
  | "planner"
  | "analytics"
  | "brand"
  | "ai-highlights"
  | "video-editor"
  | "processing-jobs"
  | "recordings";

export interface FounderNavItem {
  id: string;
  label: string;
  testId: string;
  target: NavRouteTarget;
  /** Prototype id when the founder label differs (e.g. overview → home). */
  prototypeId?: string;
}

/** Founder-facing nav map. Prototype routes (Home, Projects, Capture) stay wired. */
export const FOUNDER_NAV: readonly FounderNavItem[] = [
  { id: "overview", label: "Overview", testId: "home", target: { kind: "home" }, prototypeId: "home" },
  { id: "projects", label: "Projects", testId: "projects", target: { kind: "projects" } },
  { id: "capture", label: "Capture", testId: "capture", target: { kind: "capture" } },
  { id: "create", label: "Create", testId: "create", target: { kind: "home" } },
  { id: "all-videos", label: "All Videos", testId: "all-videos", target: { kind: "library", filter: "all" } },
  { id: "my-folders", label: "My Folders", testId: "my-folders", target: { kind: "library", filter: "folders" } },
  { id: "favorites", label: "Favorites", testId: "favorites", target: { kind: "library", filter: "favorites" } },
  { id: "trash", label: "Trash", testId: "trash", target: { kind: "library", filter: "trash" } },
  { id: "horizontal", label: "Horizontal Videos", testId: "horizontal-videos", target: { kind: "library", filter: "horizontal" } },
  { id: "vertical", label: "Vertical Videos", testId: "vertical-videos", target: { kind: "library", filter: "vertical" } },
  { id: "square", label: "Square Videos", testId: "square-videos", target: { kind: "library", filter: "square" } },
  { id: "library", label: "Library", testId: "library", target: { kind: "library", filter: "all" } },
  { id: "ai-highlights", label: "AI Highlights", testId: "ai-highlights", target: { kind: "placeholder", id: "ai-highlights" } },
  { id: "video-editor", label: "Video Editor", testId: "video-editor", target: { kind: "placeholder", id: "video-editor" } },
  { id: "processing-jobs", label: "Processing Jobs", testId: "processing-jobs", target: { kind: "placeholder", id: "processing-jobs" } },
  { id: "recordings", label: "Recordings", testId: "recordings", target: { kind: "placeholder", id: "recordings" } },
  { id: "review", label: "Review", testId: "review", target: { kind: "placeholder", id: "review" } },
  { id: "planner", label: "Planner", testId: "planner", target: { kind: "placeholder", id: "planner" } },
  { id: "analytics", label: "Analytics", testId: "analytics", target: { kind: "placeholder", id: "analytics" } },
  { id: "brand", label: "Brand Kit", testId: "brand", target: { kind: "placeholder", id: "brand" } },
] as const;

/** Items rendered in the left shell nav (founder labels, prototype routes preserved). */
export const SHELL_NAV: readonly FounderNavItem[] = FOUNDER_NAV.filter((item) =>
  [
    "overview",
    "projects",
    "capture",
    "create",
    "all-videos",
    "my-folders",
    "favorites",
    "trash",
    "ai-highlights",
    "video-editor",
    "processing-jobs",
    "recordings",
    "review",
    "planner",
    "analytics",
    "brand",
  ].includes(item.id),
);

export function founderNavById(id: string): FounderNavItem | undefined {
  return FOUNDER_NAV.find((item) => item.id === id);
}