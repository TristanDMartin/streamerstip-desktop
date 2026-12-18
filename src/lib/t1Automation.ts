/** Test-only helpers when `TIPPY_T1_AUTOMATION=1` (unattended capture, no WKWebView clicks). */

export function parseT1OpenProjectId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 80) {
    return null;
  }
  if (!/^proj_[a-zA-Z0-9_]+$/.test(trimmed)) {
    return null;
  }
  return trimmed;
}