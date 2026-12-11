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
  | "processing-jobs"
  | "twitch-clips"
  | "live-clips";

export interface FounderNavItem {
  id: string;
  label: string;
  testId: string;
  target: NavRouteTarget;
  badge?: string;
  prototypeId?: string;
}

/** Full founder destination map. Shell rail uses SHELL_NAV only. */
export const FOUNDER_NAV: readonly FounderNavItem[] = [
  { id: "overview", label: "Home", testId: "home", target: { kind: "home" }, prototypeId: "home" },
  { id: "projects", label: "Projects", testId: "projects", target: { kind: "projects" } },
  { id: "capture", label: "StreamReady", testId: "streamready", target: { kind: "capture" } },
  { id: "library", label: "Media Library", testId: "library", target: { kind: "library", filter: "all" } },
  { id: "ai-highlights", label: "AI Highlights", testId: "ai-highlights", target: { kind: "highlights" } },
  { id: "planner", label: "Planner", testId: "planner", target: { kind: "planner" } },
  { id: "review", label: "Approvals", testId: "approvals", target: { kind: "review" } },
  { id: "tippy-ai", label: "Ask Tippy", testId: "ask-tippy", target: { kind: "tippy" } },
  { id: "settings", label: "Settings", testId: "settings", target: { kind: "settings" } },
  // Reachable from Projects / Media Library / AI Highlights — not a primary shell destination
  { id: "video-editor", label: "Edit Clip", testId: "video-editor", target: { kind: "edit-clip" } },
  { id: "create", label: "New Project", testId: "create", target: { kind: "home" } },
  // Contextual / settings destinations — not primary shell pages
  { id: "templates", label: "Templates", testId: "templates", target: { kind: "placeholder", id: "templates" } },
  { id: "brand", label: "Brand Kit", testId: "brand", target: { kind: "placeholder", id: "brand" } },
  { id: "integrations", label: "Integrations", testId: "integrations", target: { kind: "placeholder", id: "integrations" } },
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
  {
    id: "twitch-clips",
    label: "Twitch Clips",
    testId: "twitch-clips",
    target: { kind: "placeholder", id: "twitch-clips" },
  },
  {
    id: "live-clips",
    label: "Live Clips",
    testId: "live-clips",
    target: { kind: "placeholder", id: "live-clips" },
  },
] as const;

/** V1 clipping-first primary sidebar (hide Projects, Planner, Approvals, Ask Tippy). */
const SHELL_PRIMARY_ORDER = [
  "overview",
  "recordings",
  "ai-highlights",
  "twitch-clips",
  "live-clips",
  "library",
  "capture",
] as const;

export const SHELL_NAV: readonly FounderNavItem[] = SHELL_PRIMARY_ORDER.map(
  (id) => FOUNDER_NAV.find((item) => item.id === id),
).filter((item): item is FounderNavItem => Boolean(item));

export const SHELL_SETTINGS_NAV: FounderNavItem = FOUNDER_NAV.find(
  (item) => item.id === "settings",
)!;

export function founderNavById(id: string): FounderNavItem | undefined {
  return FOUNDER_NAV.find((item) => item.id === id);
}
