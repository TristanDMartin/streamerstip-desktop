import { describe, expect, it } from "vitest";

/** Pure helpers mirroring About/diagnostics identity checks. */
export function isExpectedAcceptanceDataDir(dataDir: string | null | undefined): boolean {
  if (!dataDir) return false;
  const normalized = dataDir.replace(/\//g, "\\").toLowerCase();
  return normalized.includes("tippy studio unified acceptance df86e12min");
}

export function isDefaultDesktopDataDir(dataDir: string | null | undefined): boolean {
  if (!dataDir) return false;
  const normalized = dataDir.replace(/\//g, "\\").toLowerCase();
  return normalized.includes("com.streamerstip.desktop");
}

export function identityWarning(input: {
  dataDir: string | null;
  expectedCommitPrefix: string;
  actualCommit: string | null;
}): string | null {
  if (isDefaultDesktopDataDir(input.dataDir) && !isExpectedAcceptanceDataDir(input.dataDir)) {
    return "Data folder is the default desktop identity, not Tippy Studio Unified Acceptance DF86e12min.";
  }
  if (
    input.actualCommit &&
    input.expectedCommitPrefix &&
    !input.actualCommit.toLowerCase().startsWith(input.expectedCommitPrefix.toLowerCase())
  ) {
    return `Build commit ${input.actualCommit} does not match expected ${input.expectedCommitPrefix}.`;
  }
  return null;
}

describe("runtime identity indicator", () => {
  it("flags default com.streamerstip.desktop data dir as wrong for DF86e12min acceptance", () => {
    expect(
      isDefaultDesktopDataDir("C:\\Users\\Gaming\\AppData\\Roaming\\com.streamerstip.desktop"),
    ).toBe(true);
    expect(
      isExpectedAcceptanceDataDir(
        "C:\\Users\\Gaming\\AppData\\Local\\Tippy Studio Unified Acceptance DF86e12min",
      ),
    ).toBe(true);
    expect(
      identityWarning({
        dataDir: "C:\\Users\\Gaming\\AppData\\Roaming\\com.streamerstip.desktop",
        expectedCommitPrefix: "4167662",
        actualCommit: "4167662db82d10c086469e19f71c0d7f3aa07ffb",
      }),
    ).toMatch(/default desktop identity/i);
  });

  it("accepts matching DF86e12min data dir + commit prefix", () => {
    expect(
      identityWarning({
        dataDir: "C:\\Users\\Gaming\\AppData\\Local\\Tippy Studio Unified Acceptance DF86e12min",
        expectedCommitPrefix: "4167662",
        actualCommit: "4167662db82d10c086469e19f71c0d7f3aa07ffb",
      }),
    ).toBeNull();
  });
});
