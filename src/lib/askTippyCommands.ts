export type TippyCreatorCommand =
  | { kind: "find_highlights" }
  | { kind: "improve_clip" }
  | { kind: "adjust_composition" }
  | { kind: "prepare_planner" }
  | { kind: "publish_blocked" }
  | { kind: "unknown" };

/** Map ordinary creator Ask Tippy phrasing to validated local commands. */
export function interpretAskTippyCommand(text: string): TippyCreatorCommand {
  const value = text.trim().toLowerCase();
  if (!value) return { kind: "unknown" };
  if (/\b(publish|upload|go live|post now)\b/.test(value)) return { kind: "publish_blocked" };
  if (/\b(planner|schedule|draft)\b/.test(value) && /\b(prepare|send|queue|add|create)\b/.test(value)) {
    return { kind: "prepare_planner" };
  }
  if (/\b(composition|framing|layout|webcam|facecam|caption)\b/.test(value)) {
    return { kind: "adjust_composition" };
  }
  if (/\b(improve|tighten|edit|fix)\b/.test(value) && /\b(clip|highlight|video)\b/.test(value)) {
    return { kind: "improve_clip" };
  }
  if (/\b(find|best|highlight|clip|moment)\b/.test(value)) return { kind: "find_highlights" };
  return { kind: "unknown" };
}

export function messageForAskTippyCommand(command: TippyCreatorCommand): string | null {
  switch (command.kind) {
    case "publish_blocked":
      return "Publishing stays blocked until you authorize it separately. Approve clips in Review, then queue Planner drafts — Tippy will not post for you.";
    case "prepare_planner":
      return "Open Planner to queue approved clips as StreamersTip drafts. Approval never publishes. Sync stays local/mocked until staging is authorized.";
    case "adjust_composition":
      return "Open the highlight in Review or the editor to adjust framing and captions. Automatic Director already chose a safe layout; uncertain webcam crops stay full-frame.";
    case "improve_clip":
      return "Use Review to edit boundaries, then approve the Quick, Social, or Full version you prefer. Changes persist in your library.";
    case "find_highlights":
      return "Open AI Highlights to review Tippy’s recommendations with evidence and durations. Empty chat still yields speech and visual discoveries when present.";
    default:
      return null;
  }
}
