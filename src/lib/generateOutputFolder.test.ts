import { describe, expect, it } from "vitest";

import type { ExportRecord, LibraryItem } from "../types";
import {
  assumedUuidOutputPath,
  GENERATE_SAVED_NOTE,
  registeredGenerateOutputPath,
  registeredLibraryExportPath,
  resolveDirectorRenderOutput,
  resolveOpenFolderAssetPath,
} from "./generateOutputFolder";
import { editorNoteTone } from "./compositionPreview";

function libraryItem(sourcePath: string): LibraryItem {
  return {
    id: "lib_1",
    kind: "export",
    title: "clip",
    sourcePath,
    projectId: "proj_1",
    mediaId: "media_1",
    width: 1920,
    height: 1080,
    durationMs: 10_000,
    favorite: false,
    trashedAt: null,
    createdAt: "2026-12-12T00:00:00.000Z",
    missing: false,
    aspect: "horizontal",
  };
}

function exportRecord(path: string): ExportRecord {
  return {
    exportId: "exp_1",
    mediaId: "media_1",
    path,
    createdAt: "2026-12-12T00:00:00.000Z",
    sequenceId: "seq_1",
  };
}

describe("generate output folder", () => {
  const uuidH =
    "C:/Tippy/projects/proj/derived/director/1994b3b686c64fd38d0dec7d392cd0cb";
  const uuidV =
    "C:/Tippy/projects/proj/derived/director/9eec4b71311349b6abe44d50315f2c7e";
  const identityH =
    "C:/Tippy/projects/proj/derived/director/r-2051f206550dbe70531a/horizontal.mp4";
  const identityV =
    "C:/Tippy/projects/proj/derived/director/r-0b502d93a6b94d96d1bb/vertical.mp4";

  it("Open Folder uses identity library path, not assumed uuid dir", () => {
    const horizontal = resolveOpenFolderAssetPath({
      assumedUuidPath: assumedUuidOutputPath(uuidH, "horizontal"),
      registeredLibraryPath: identityH,
    });
    expect(horizontal).toBe(identityH);
    expect(horizontal).toContain("r-2051f206");
    expect(horizontal).not.toContain("1994b3b6");
    const vertical = resolveOpenFolderAssetPath({
      assumedUuidPath: assumedUuidOutputPath(uuidV, "vertical"),
      registeredLibraryPath: identityV,
    });
    expect(vertical).toBe(identityV);
    expect(vertical).toContain("r-0b502d93");
    expect(vertical).not.toContain("9eec4b71");
  });

  it("does not invent a directory when library has no asset", () => {
    expect(
      resolveOpenFolderAssetPath({
        assumedUuidPath: assumedUuidOutputPath(uuidH, "horizontal"),
        registeredLibraryPath: null,
      }),
    ).toBeNull();
  });

  it("reads identity outputDir from director-render, not requested uuid", () => {
    const horizontal = resolveDirectorRenderOutput({
      requestedOutputDir: uuidH,
      orientation: "horizontal",
      render: {
        requestedOutputDir: uuidH,
        outputDir:
          "C:/Tippy/projects/proj/derived/director/r-2051f206550dbe70531a",
        outputs: [{ id: "horizontal", path: identityH }],
      },
    });
    expect(horizontal).toBe(identityH);
    const vertical = resolveDirectorRenderOutput({
      requestedOutputDir: uuidV,
      orientation: "vertical",
      render: {
        requestedOutputDir: uuidV,
        outputDir:
          "C:/Tippy/projects/proj/derived/director/r-0b502d93a6b94d96d1bb",
        outputs: [{ id: "vertical", path: identityV }],
      },
    });
    expect(vertical).toBe(identityV);
  });

  it("registers generate exports by identity path", () => {
    expect(
      registeredGenerateOutputPath([exportRecord(identityH)], "horizontal"),
    ).toBe(identityH);
    expect(
      registeredGenerateOutputPath(
        [exportRecord(assumedUuidOutputPath(uuidH, "horizontal"))],
        "horizontal",
      ),
    ).toBeNull();
    expect(
      registeredLibraryExportPath([libraryItem(identityV)], identityV),
    ).toBe(identityV);
  });

  it("keeps the identity toast as a success note", () => {
    expect(editorNoteTone(GENERATE_SAVED_NOTE)).toBe("info");
  });
});
