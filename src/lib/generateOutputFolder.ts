import { sameSourcePath } from "./library";
import type { ExportRecord, LibraryItem } from "../types";

export const GENERATE_SAVED_NOTE = "Saved to Media Library.";

export function isUuidDirectorDirName(name: string): boolean {
  return /^[0-9a-f]{32}$/i.test(name.trim());
}

export function isIdentityDirectorDirName(name: string): boolean {
  return /^r-[0-9a-f]+$/i.test(name.trim());
}

/** Explorer opens this folder. Never a \\?\ /select of the catalog file. */
export function explorerRevealFolder(registeredFilePath: string): string | null {
  const trimmed = registeredFilePath.trim();
  if (!trimmed) {
    return null;
  }
  let file = trimmed;
  if (file.startsWith("\\\\?\\UNC\\")) {
    file = `\\\\${file.slice("\\\\?\\UNC\\".length)}`;
  } else if (file.startsWith("\\\\?\\")) {
    file = file.slice("\\\\?\\".length);
  }
  const slash = file.includes("\\") ? "\\" : "/";
  const parts = file.replace(/\\/g, "/").replace(/\/+$/, "").split("/");
  if (parts.length < 2) {
    return null;
  }
  parts.pop();
  const folder = parts.join("/");
  return slash === "\\" ? folder.replace(/\//g, "\\") : folder;
}

export function directorParentDirName(path: string): string {
  const parts = path
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .split("/");
  return parts.length >= 2 ? (parts[parts.length - 2] ?? "") : "";
}

export function assumedUuidOutputPath(
  requestedOutputDir: string,
  orientation: "horizontal" | "vertical",
): string {
  return `${requestedOutputDir.replace(/[\\/]+$/, "")}/${orientation}.mp4`;
}

/** Open Folder uses the registered library asset only. Never a uuid guess. */
export function resolveOpenFolderAssetPath(input: {
  assumedUuidPath?: string | null;
  registeredLibraryPath: string | null | undefined;
}): string | null {
  const registered = input.registeredLibraryPath?.trim() ?? "";
  if (!registered) {
    return null;
  }
  const assumed = input.assumedUuidPath?.trim() ?? "";
  if (assumed && sameSourcePath(registered, assumed)) {
    if (isUuidDirectorDirName(directorParentDirName(assumed))) {
      return null;
    }
  }
  return registered;
}

export function resolveDirectorRenderOutput(input: {
  requestedOutputDir: string;
  orientation: "horizontal" | "vertical";
  render: {
    requestedOutputDir?: string;
    outputDir?: string;
    outputs?: Array<{ id?: string; path?: string }>;
  };
}): string | null {
  const requested = input.requestedOutputDir.trim();
  const renderRequested = input.render.requestedOutputDir?.trim() ?? "";
  if (
    renderRequested &&
    !sameSourcePath(renderRequested, requested)
  ) {
    return null;
  }
  const fromOutputs = input.render.outputs?.find(
    (item) => item.id === input.orientation && item.path?.trim(),
  )?.path;
  if (fromOutputs?.trim()) {
    return fromOutputs.trim();
  }
  const outputDir = input.render.outputDir?.trim();
  if (!outputDir) {
    return null;
  }
  return `${outputDir.replace(/[\\/]+$/, "")}/${input.orientation}.mp4`;
}

export function registeredGenerateOutputPath(
  exports: ExportRecord[],
  orientation: "horizontal" | "vertical",
): string | null {
  const suffix = `/${orientation}.mp4`;
  const latest = [...exports].reverse().find((item) => {
    const normalized = item.path.replace(/\\/g, "/").toLowerCase();
    return normalized.endsWith(suffix);
  });
  const path = latest?.path.trim() ?? "";
  if (!path) {
    return null;
  }
  if (isUuidDirectorDirName(directorParentDirName(path))) {
    return null;
  }
  return path;
}

export function registeredLibraryExportPath(
  items: LibraryItem[],
  identityPath: string,
): string | null {
  const live = items.find(
    (item) =>
      !item.trashedAt &&
      !item.missing &&
      sameSourcePath(item.sourcePath, identityPath),
  );
  return live?.sourcePath ?? null;
}
