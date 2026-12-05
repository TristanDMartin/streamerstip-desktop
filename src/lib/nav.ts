export type NavRouteTarget =
  | { kind: "home" }
  | { kind: "projects" }
  | { kind: "capture" }
  | { kind: "highlights" }
  | { kind: "review" }
  | { kind: "planner" }
  | { kind: "edit-clip" }
  | { kind: "settings" }
  | { kind: "library"; filter: LibraryNavFilter }
  | { kind: "placeholder"; id: PlaceholderDestinationId };

export type LibraryNavFilter =
  | "all"
  | "favorites"
  | "trash"
  | "horizontal"
  | "vertical"
  | "square"
  | "folders"
  | "recordings";

export type PlaceholderDestinationId =
  | "review"
  | "analytics"
  | "brand"
  | "processing-jobs";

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
  { id: "capture", label: "StreamReady", testId: "capture", target: { kind: "capture" } },
  { id: "create", label: "Create", testId: "create", target: { kind: "home" } },
  { id: "all-videos", label: "All Videos", testId: "all-videos", target: { kind: "library", filter: "all" } },
  { id: "my-folders", label: "My Folders", testId: "my-folders", target: { kind: "library", filter: "folders" } },
  { id: "favorites", label: "Favorites", testId: "favorites", target: { kind: "library", filter: "favorites" } },
  { id: "trash", label: "Trash", testId: "trash", target: { kind: "library", filter: "trash" } },
  { id: "horizontal", label: "Horizontal Videos", testId: "horizontal-videos", target: { kind: "library", filter: "horizontal" } },
  { id: "vertical", label: "Vertical Videos", testId: "vertical-videos", target: { kind: "library", filter: "vertical" } },
  { id: "square", label: "Square Videos", testId: "square-videos", target: { kind: "library", filter: "square" } },
  { id: "library", label: "Library", testId: "library", target: { kind: "library", filter: "all" } },
  { id: "ai-highlights", label: "AI Highlights", testId: "ai-highlights", target: { kind: "highlights" } },
  { id: "video-editor", label: "Edit Clip", testId: "video-editor", target: { kind: "edit-clip" } },
  { id: "processing-jobs", label: "Processing Jobs", testId: "processing-jobs", target: { kind: "placeholder", id: "processing-jobs" } },
  { id: "recordings", label: "Recordings", testId: "recordings", target: { kind: "library", filter: "recordings" } },
  { id: "review", label: "Approvals", testId: "review", target: { kind: "review" } },
  { id: "planner", label: "Planner", testId: "planner", target: { kind: "planner" } },
  { id: "settings", label: "Settings", testId: "settings", target: { kind: "settings" } },
  { id: "analytics", label: "Analytics", testId: "analytics", target: { kind: "placeholder", id: "analytics" } },
  { id: "brand", label: "Brand Kit", testId: "brand", target: { kind: "placeholder", id: "brand" } },
] as const;

/** Items rendered in the left shell nav (founder labels, prototype routes preserved). */
const SHELL_NAV_ORDER = [
  "overview",
  "projects",
  "capture",
  "create",
  "library",
  "ai-highlights",
  "video-editor",
  "review",
  "planner",
  "settings",
  "all-videos",
  "my-folders",
  "favorites",
  "trash",
  "processing-jobs",
  "recordings",
  "analytics",
  "brand",
] as const;

export const SHELL_NAV: readonly FounderNavItem[] = SHELL_NAV_ORDER.map(
  (id) => FOUNDER_NAV.find((item) => item.id === id),
).filter((item): item is FounderNavItem => Boolean(item));

export function founderNavById(id: string): FounderNavItem | undefined {
  return FOUNDER_NAV.find((item) => item.id === id);
}