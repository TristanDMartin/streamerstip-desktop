export const INTELLIGENCE_MODES = ["tippy-local", "tippy-ai-enhanced"] as const;
export type IntelligenceMode = (typeof INTELLIGENCE_MODES)[number];

export function isIntelligenceMode(value: string): value is IntelligenceMode {
  return (INTELLIGENCE_MODES as readonly string[]).includes(value);
}

export function intelligenceModeLabel(mode: IntelligenceMode): string {
  return mode === "tippy-ai-enhanced" ? "Tippy AI Enhanced" : "Tippy Local";
}

/** Live Anthropic / StreamersTip gateway stays gated. Enhanced mode uses mocked Claude only. */
export function intelligenceModeUsesClaudeMock(mode: IntelligenceMode): boolean {
  return mode === "tippy-ai-enhanced";
}
