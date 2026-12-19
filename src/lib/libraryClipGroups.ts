import type { LibraryItem } from "../types";

export interface LibraryClipGroup {
  key: string;
  item: LibraryItem;
  horizontal: LibraryItem | null;
  vertical: LibraryItem | null;
  extras: LibraryItem[];
}

function encounterKey(item: LibraryItem): string {
  const encounterId =
    item.encounter?.id?.trim() ||
    item.encounterId?.trim() ||
    (item.id.startsWith("encounter:") ? item.id.slice("encounter:".length) : "");
  return encounterId ? `encounter:${encounterId}` : item.id;
}

function exportAspect(item: LibraryItem): "horizontal" | "vertical" | "other" {
  if (item.aspect === "horizontal" || item.aspect === "vertical") {
    return item.aspect;
  }
  if (item.width && item.height) {
    return item.height > item.width ? "vertical" : "horizontal";
  }
  const title = item.title.toLowerCase();
  if (title.includes("vertical") || title.includes("portrait")) {
    return "vertical";
  }
  if (title.includes("horizontal") || title.includes("landscape")) {
    return "horizontal";
  }
  return "other";
}

export function groupLibraryClips(items: LibraryItem[]): LibraryClipGroup[] {
  const groups = new Map<string, LibraryClipGroup>();
  const leftovers: LibraryItem[] = [];
  for (const item of items) {
    if (item.encounter) {
      const key = encounterKey(item);
      groups.set(key, {
        key,
        item,
        horizontal: null,
        vertical: null,
        extras: [],
      });
      continue;
    }
    leftovers.push(item);
  }
  for (const item of leftovers) {
    if (item.kind !== "export" && item.kind !== "generated" && item.kind !== "clip") {
      groups.set(item.id, {
        key: item.id,
        item,
        horizontal: item.aspect === "horizontal" ? item : null,
        vertical: item.aspect === "vertical" ? item : null,
        extras: [],
      });
      continue;
    }
    const parent = encounterKey(item);
    let group = groups.get(parent);
    if (!group && parent !== item.id) {
      group = {
        key: parent,
        item,
        horizontal: null,
        vertical: null,
        extras: [],
      };
      groups.set(parent, group);
    }
    if (!group) {
      groups.set(item.id, {
        key: item.id,
        item,
        horizontal: exportAspect(item) === "horizontal" ? item : null,
        vertical: exportAspect(item) === "vertical" ? item : null,
        extras: [],
      });
      continue;
    }
    const aspect = exportAspect(item);
    if (aspect === "horizontal" && !group.horizontal) {
      group.horizontal = item;
    } else if (aspect === "vertical" && !group.vertical) {
      group.vertical = item;
    } else {
      group.extras.push(item);
    }
  }
  return [...groups.values()];
}

export function libraryClipFormats(group: LibraryClipGroup): string[] {
  const formats: string[] = [];
  if (group.horizontal || group.item.aspect === "horizontal") {
    formats.push("Horizontal");
  }
  if (group.vertical || group.item.aspect === "vertical") {
    formats.push("Vertical");
  }
  return formats;
}

export function libraryFileExists(
  item: LibraryItem | null | undefined,
): boolean {
  return Boolean(item && !item.missing && item.sourcePath.trim());
}

export function isLibraryClipFile(item: LibraryItem): boolean {
  return item.kind === "export" || item.kind === "generated" || item.kind === "clip";
}
