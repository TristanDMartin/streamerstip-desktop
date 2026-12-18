/**
 * V1 clipping-first surface flags.
 * Advanced multitrack editor code stays in the tree; entry points stay hidden.
 */
export const SHOW_ADVANCED_EDITOR = false;

/** Persistent right-rail Tippy chat stays hidden; Ask Tippy is a destination. */
export const SHOW_PERSISTENT_CHAT_RAIL = false;

/** Planner stays in the tree for saved drafts; it is not a primary destination. */
export const SHOW_PLANNER_NAV = false;

/** One source player for recording review; H/V composition only after clip select. */
export const V1_RECORDING_REVIEW = !SHOW_ADVANCED_EDITOR;

/** Lightweight studio tools kept on the V1 clipping surface. */
export const V1_STUDIO_TOOLS = ["ai", "captions", "layouts"] as const;

export const V1_HIDDEN_STUDIO_TOOL_IDS = ["auto-edit", "censor"] as const;

export type V1StudioTool = (typeof V1_STUDIO_TOOLS)[number];

export function isV1StudioTool(id: string): id is V1StudioTool {
  return (V1_STUDIO_TOOLS as readonly string[]).includes(id);
}

/** Full-source player until a clip is selected (recording review rail). */
export function usesRecordingSourcePlayback(clipReviewActive: boolean): boolean {
  return V1_RECORDING_REVIEW && !clipReviewActive;
}
