/** Persist last opened project for cold-start restore (ED-016). */
export const LAST_PROJECT_KEY = "tippy-last-project-id";

export function readLastProjectId(
  storage: Pick<Storage, "getItem"> = localStorage,
): string | null {
  const raw = storage.getItem(LAST_PROJECT_KEY);
  if (!raw) return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function writeLastProjectId(
  projectId: string,
  storage: Pick<Storage, "setItem"> = localStorage,
): void {
  const trimmed = projectId.trim();
  if (!trimmed) return;
  storage.setItem(LAST_PROJECT_KEY, trimmed);
}

export function clearLastProjectId(
  storage: Pick<Storage, "removeItem"> = localStorage,
): void {
  storage.removeItem(LAST_PROJECT_KEY);
}
