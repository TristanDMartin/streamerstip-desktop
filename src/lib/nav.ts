export type NavRouteTarget =
  | { kind: "home" }
  | { kind: "projects" }
  | { kind: "capture" }
  | { kind: "highlights" }
  | { kind: "review" }
  | { kind: "planner" }
  | { kind: "edit-clip" }
  | { kind: "settings" }
  | { kind: "tippy" }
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
  | "templates"
  | "integrations"
  | "brand"
  | "analytics"
  | "processing-jobs";

export interface FounderNavItem {
  id: string;
  label: string;
  testId: string;
  target: NavRouteTarget;
  badge?: string;
  prototypeId?: string;
}

/** Tippy Studio shell nav — matches approved Edit Clip reference. */
export const FOUNDER_NAV: readonly FounderNavItem[] = [
  { id: "studio", label: "Studio", testId: "studio", target: { kind: "edit-clip" } },
  { id: "overview", label: "Home", testId: "home", target: { kind: "home" }, prototypeId: "home" },
  { id: "projects", label: "Projects", testId: "projects", target: { kind: "projects" } },
  { id: "library", label: "Media Library", testId: "library", target: { kind: "library", filter: "all" } },
  { id: "templates", label: "Templates", testId: "templates", target: { kind: "placeholder", id: "templates" } },
  { id: "ai-tools", label: "AI Tools", testId: "ai-tools", target: { kind: "highlights" } },
  { id: "brand", label: "Brand Kit", testId: "brand", target: { kind: "placeholder", id: "brand" } },
  { id: "integrations", label: "Integrations", testId: "integrations", target: { kind: "capture" } },
  { id: "tippy-ai", label: "Tippy", testId: "tippy-ai", target: { kind: "tippy" }, badge: "AI" },
  { id: "settings", label: "Settings", testId: "settings", target: { kind: "settings" } },
  // Secondary destinations kept wired but not in the primary shell rail
  { id: "capture", label: "StreamReady", testId: "capture", target: { kind: "capture" } },
  { id: "ai-highlights", label: "AI Highlights", testId: "ai-highlights", target: { kind: "highlights" } },
  { id: "video-editor", label: "Edit Clip", testId: "video-editor", target: { kind: "edit-clip" } },
  { id: "review", label: "Approvals", testId: "review", target: { kind: "review" } },
  { id: "planner", label: "Planner", testId: "planner", target: { kind: "planner" } },
  { id: "all-videos", label: "All Videos", testId: "all-videos", target: { kind: "library", filter: "all" } },
  { id: "my-folders", label: "My Folders", testId: "my-folders", target: { kind: "library", filter: "folders" } },
  { id: "favorites", label: "Favorites", testId: "favorites", target: { kind: "library", filter: "favorites" } },
  { id: "trash", label: "Trash", testId: "trash", target: { kind: "library", filter: "trash" } },
  { id: "recordings", label: "Recordings", testId: "recordings", target: { kind: "library", filter: "recordings" } },
  { id: "horizontal", label: "Horizontal Videos", testId: "horizontal-videos", target: { kind: "library", filter: "horizontal" } },
  { id: "vertical", label: "Vertical Videos", testId: "vertical-videos", target: { kind: "library", filter: "vertical" } },
  { id: "square", label: "Square Videos", testId: "square-videos", target: { kind: "library", filter: "square" } },
  { id: "processing-jobs", label: "Processing Jobs", testId: "processing-jobs", target: { kind: "placeholder", id: "processing-jobs" } },
  { id: "analytics", label: "Analytics", testId: "analytics", target: { kind: "placeholder", id: "analytics" } },
  { id: "create", label: "Create", testId: "create", target: { kind: "home" } },
] as const;

const SHELL_NAV_ORDER = [
  "studio",
  "overview",
  "projects",
  "library",
  "templates",
  "ai-tools",
  "brand",
  "integrations",
  "tippy-ai",
  "settings",
] as const;

export const SHELL_NAV: readonly FounderNavItem[] = SHELL_NAV_ORDER.map(
  (id) => FOUNDER_NAV.find((item) => item.id === id),
).filter((item): item is FounderNavItem => Boolean(item));

export function founderNavById(id: string): FounderNavItem | undefined {
  return FOUNDER_NAV.find((item) => item.id === id);
}
