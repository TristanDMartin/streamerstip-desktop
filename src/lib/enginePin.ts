import type { EngineIdentity } from "../types";

export type { EngineIdentity };

export function parseExpectedEngineSha(markdown: string): string | null {
  const match = markdown.match(/`([0-9a-f]{40})`/i);
  return match ? match[1].toLowerCase() : null;
}

export function parseManifestEngineSha(manifest: string): string | null {
  try {
    const parsed = JSON.parse(manifest) as { expectedEngineSha?: string };
    const sha = parsed.expectedEngineSha?.trim().toLowerCase() ?? "";
    return /^[0-9a-f]{40}$/.test(sha) ? sha : null;
  } catch {
    return null;
  }
}

export const CREATOR_ENGINE_MISMATCH_MESSAGE =
  "Generate is unavailable because this app and the analysis engine do not match. Open Settings for details.";

export function creatorEngineMismatchMessage(
  identity: EngineIdentity | null | undefined,
): string {
  if (!identity || identity.matches) {
    return "";
  }
  return CREATOR_ENGINE_MISMATCH_MESSAGE;
}

export const CREATOR_SAFE_ACTION_MESSAGE =
  "That could not be finished. Try again, or open Settings if this keeps happening.";

function creatorMessageLooksTechnical(text: string): boolean {
  return (
    /[0-9a-f]{8,}/i.test(text) ||
    /[A-Za-z]:[\\/]/.test(text) ||
    /(?:^|\s)\/(?:Users|home|tmp|var)\//.test(text) ||
    /\b(?:stack|traceback|expected:|actual:|loaded:|canonical:)\b/i.test(text)
  );
}

export function creatorSafeGalleryMessage(message: string): string {
  const text = message.trim();
  if (!text) {
    return "";
  }
  if (creatorMessageLooksTechnical(text)) {
    return "This clip could not be prepared. Try again, or open Settings if Generate stays unavailable.";
  }
  return text;
}

export function creatorSafeCreatorMessage(message: string): string {
  const text = message.trim();
  if (!text) {
    return "";
  }
  if (creatorMessageLooksTechnical(text)) {
    return CREATOR_SAFE_ACTION_MESSAGE;
  }
  return text;
}

export function engineShaMatches(actual: string, expected: string): boolean {
  const left = actual.trim().toLowerCase();
  const right = expected.trim().toLowerCase();
  if (left.length < 7 || right.length < 7) {
    return false;
  }
  return left === right || left.startsWith(right) || right.startsWith(left);
}

export function engineMismatchPrompt(identity: EngineIdentity): string {
  if (identity.matches) {
    return "";
  }
  return (
    identity.refuseMessage ||
    [
      "Generate refused: loaded engine SHA does not match expected.",
      `expected: ${identity.expectedSha}`,
      `actual:   ${identity.actualSha ?? "(unreadable)"}`,
      `loaded:   ${identity.loadedRoot ?? "(none)"}`,
      `canonical: ${identity.canonicalRoot ?? "(none)"}`,
      `source: ${identity.source}`,
    ].join("\n")
  );
}
