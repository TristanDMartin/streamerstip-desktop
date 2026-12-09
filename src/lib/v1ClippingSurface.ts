/**
 * V1 clipping-first surface flags.
 * Advanced multitrack editor code stays in the tree; entry points stay hidden.
 */
export const SHOW_ADVANCED_EDITOR = false;

/** Lightweight studio tools kept on the V1 clipping surface. */
export const V1_STUDIO_TOOLS = ["ai", "captions", "layouts"] as const;

export type V1StudioTool = (typeof V1_STUDIO_TOOLS)[number];

export function isV1StudioTool(id: string): id is V1StudioTool {
  return (V1_STUDIO_TOOLS as readonly string[]).includes(id);
}
