import type { EngineIdentity } from "../types";

export type { EngineIdentity };

export function parseExpectedEngineSha(markdown: string): string | null {
  const match = markdown.match(/`([0-9a-f]{40})`/i);
  return match ? match[1].toLowerCase() : null;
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
