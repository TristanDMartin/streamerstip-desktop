import { describe, expect, it } from "vitest";

import {
  isMediaOnlyImportJobSet,
  isMediaOnlyImportJobType,
  isOpenImportJobState,
} from "./mediaOnlyImport";

describe("mediaOnlyImport helpers", () => {
  it("recognizes probe and thumbnail as media-only import jobs", () => {
    expect(isMediaOnlyImportJobType("probe_media")).toBe(true);
    expect(isMediaOnlyImportJobType("create_thumbnail")).toBe(true);
    expect(isMediaOnlyImportJobType("create_preview_window")).toBe(false);
    expect(isMediaOnlyImportJobType("canonical_vod_job")).toBe(false);
  });

  it("treats probe+thumb job sets as media-only", () => {
    expect(
      isMediaOnlyImportJobSet([
        { type: "probe_media" },
        { type: "create_thumbnail" },
      ]),
    ).toBe(true);
    expect(
      isMediaOnlyImportJobSet([
        { type: "probe_media" },
        { type: "canonical_vod_job" },
      ]),
    ).toBe(false);
    expect(isMediaOnlyImportJobSet([])).toBe(false);
  });

  it("flags in-flight import job states", () => {
    expect(isOpenImportJobState("queued")).toBe(true);
    expect(isOpenImportJobState("running")).toBe(true);
    expect(isOpenImportJobState("paused")).toBe(true);
    expect(isOpenImportJobState("completed")).toBe(false);
    expect(isOpenImportJobState("failed")).toBe(false);
    expect(isOpenImportJobState("cancelled")).toBe(false);
  });
});
