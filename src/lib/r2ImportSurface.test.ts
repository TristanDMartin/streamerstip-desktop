import { describe, expect, it } from "vitest";
import {
  isMediaOnlyImportJobSet,
  isMediaOnlyImportJobType,
  isOpenImportJobState,
} from "./mediaOnlyImport";
import { PREVIEW_WINDOW_MS } from "./previewWindow";
import { resolveTrimAtPlayhead } from "./trimAtPlayhead";
import { SHOW_ADVANCED_EDITOR } from "./v1ClippingSurface";

describe("r2 import/play/trim surface (offline)", () => {
  it("keeps media-only import jobs lightweight", () => {
    expect(isMediaOnlyImportJobType("probe_media")).toBe(true);
    expect(isMediaOnlyImportJobType("create_thumbnail")).toBe(true);
    expect(isMediaOnlyImportJobType("scout_moments")).toBe(false);
    expect(isMediaOnlyImportJobType("canonical_vod_job")).toBe(false);
    expect(
      isMediaOnlyImportJobSet([
        { type: "probe_media" },
        { type: "create_thumbnail" },
      ]),
    ).toBe(true);
    expect(
      isMediaOnlyImportJobSet([
        { type: "probe_media" },
        { type: "scout_moments" },
      ]),
    ).toBe(false);
  });

  it("tracks open import/preview states without treating terminal as busy", () => {
    expect(isOpenImportJobState("queued")).toBe(true);
    expect(isOpenImportJobState("running")).toBe(true);
    expect(isOpenImportJobState("completed")).toBe(false);
    expect(isOpenImportJobState("failed")).toBe(false);
    expect(isOpenImportJobState("cancelled")).toBe(false);
  });

  it("bounds managed preview windows", () => {
    expect(PREVIEW_WINDOW_MS).toBeGreaterThan(0);
    expect(PREVIEW_WINDOW_MS).toBeLessThanOrEqual(180_000);
  });

  it("keeps lightweight trim at playhead without multitrack", () => {
    expect(SHOW_ADVANCED_EDITOR).toBe(false);
    const trimmed = resolveTrimAtPlayhead({
      timelineInMs: 0,
      sourceInMs: 0,
      sourceOutMs: 10_000,
      playheadMs: 2_000,
    });
    expect(trimmed).toEqual({ ok: true, startMs: 2000, endMs: 10_000 });
  });
});
