import { describe, expect, it } from "vitest";

import {
  LAST_PROJECT_KEY,
  clearLastProjectId,
  readLastProjectId,
  writeLastProjectId,
} from "./lastProject";

function memoryStorage(seed: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(seed));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

describe("lastProject", () => {
  it("reads a trimmed project id", () => {
    const storage = memoryStorage({ [LAST_PROJECT_KEY]: "  proj_abc  " });
    expect(readLastProjectId(storage)).toBe("proj_abc");
  });

  it("returns null for missing or blank ids", () => {
    expect(readLastProjectId(memoryStorage())).toBeNull();
    expect(readLastProjectId(memoryStorage({ [LAST_PROJECT_KEY]: "   " }))).toBeNull();
  });

  it("writes and clears the last project id", () => {
    const storage = memoryStorage();
    writeLastProjectId("proj_xyz", storage);
    expect(readLastProjectId(storage)).toBe("proj_xyz");
    clearLastProjectId(storage);
    expect(readLastProjectId(storage)).toBeNull();
  });
});
