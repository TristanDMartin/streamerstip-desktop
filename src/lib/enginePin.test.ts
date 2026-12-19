import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  creatorEngineMismatchMessage,
  creatorSafeCreatorMessage,
  creatorSafeGalleryMessage,
  engineMismatchPrompt,
  engineShaMatches,
  parseExpectedEngineSha,
  parseManifestEngineSha,
  type EngineIdentity,
} from "./enginePin";

const enginePinMarkdown = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../../ENGINE_PIN.md"),
  "utf8",
);
const engineVersionManifest = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../../engine-version.json"),
  "utf8",
);
const enginePinRust = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../../src-tauri/src/engine_pin.rs"),
  "utf8",
);

describe("enginePin", () => {
  it("pins ENGINE_PIN.md to engine PR 131 Phase 3.3 webcam boundary commit (0292bab5)", () => {
    const actual = parseManifestEngineSha(engineVersionManifest);
    expect(actual).toBe("0292bab5f7ae8ae8598ca1216543e140832d04a1");
    expect(parseExpectedEngineSha(enginePinMarkdown)).toBe(actual);
    expect(actual).not.toBe("5e9fb55e798d96e21e47ab55cc14406a49ffada2");
    expect(actual).not.toBe("05baf90efb6aa4d920aa5d088ad878c7667cfa3a");
    expect(actual).not.toBe("53a626b4ba3461ef44570cec03492e1551424835");
    expect(actual).not.toBe("8be1613db33c778090a5d34bd1a2316086b4a676");
    expect(actual).not.toBe("23e1295f4a4ca3995d663518894213602c0ca1c1");
    expect(actual).not.toBe("29340c3be702b5d98c424b8800745e3643491542");
    expect(actual).not.toBe("fc63404b02ef572bdd672b74f0adc5ea71c2006d");
    expect(enginePinMarkdown).toContain(
      "fc63404b02ef572bdd672b74f0adc5ea71c2006d",
    );
    expect(enginePinMarkdown).toContain(
      "5edfed96807c4230176f1137a7f286d5fef3020b",
    );
    expect(enginePinMarkdown).toContain(
      "9d0b6b6180882fc799edd2215e4610f3d6e129ca",
    );
    expect(enginePinMarkdown).toContain(
      "ef6d8bc4f970607a4199ce1ce838d3a0abfe24c1",
    );
    expect(enginePinMarkdown).toContain(
      "89d3db5ccbc986d9c5d8fce96c3979652ccb7b5d",
    );
    expect(enginePinMarkdown).toContain(
      "ffc04213a24c96c4f35b73e5896e3ae2950f25da",
    );
    expect(enginePinMarkdown).toContain(
      "4500291c8ac61ecdf39273419f87c19f348775ce",
    );
    expect(enginePinMarkdown).toContain(
      "feed6490994824ceeb92cee56e46ae5cffc30abe",
    );
    expect(enginePinMarkdown).toContain("providerBatch.ts");
    expect(enginePinMarkdown).toContain("DF-86");
    expect(enginePinMarkdown).toContain(
      "af50ef84047fe8920fa5968ee1539abed86f71c2",
    );
    expect(enginePinMarkdown).toContain("tippy-runtime/engine");
    expect(actual).not.toBe("af50ef84047fe8920fa5968ee1539abed86f71c2");
    expect(actual).not.toBe("5edfed96807c4230176f1137a7f286d5fef3020b");
    expect(actual).not.toBe("9d0b6b6180882fc799edd2215e4610f3d6e129ca");
    expect(actual).not.toBe("454d5c418fcb243823739b059281d0154cbf1526");
    expect(actual).not.toBe("d170b1d05b0fdf1087abb0fdbea86a1c228acda0");
    expect(actual).not.toBe("ef6d8bc4f970607a4199ce1ce838d3a0abfe24c1");
    expect(actual).not.toBe("89d3db5ccbc986d9c5d8fce96c3979652ccb7b5d");
    expect(actual).not.toBe("ffc04213a24c96c4f35b73e5896e3ae2950f25da");
    expect(actual).not.toBe("4500291c8ac61ecdf39273419f87c19f348775ce");
    expect(actual).not.toBe("29cffe26031e799177f1e2a06101c0e74e5c1423");
    expect(enginePinRust).toContain(
      `unwrap_or_else(|| "${actual}".into())`,
    );
  });

  it("treats a stale junction SHA as a mismatch", () => {
    const pin = "9d308344eac2d301031f69de5d7908e55861cfdd";
    expect(
      engineShaMatches(
        "feed6490994824ceeb92cee56e46ae5cffc30abe",
        pin,
      ),
    ).toBe(false);
    expect(engineShaMatches("ffc04213", pin)).toBe(false);
    expect(engineShaMatches("4500291c", pin)).toBe(false);
    expect(engineShaMatches("89d3db5c", pin)).toBe(false);
    expect(engineShaMatches("5e2bb462", pin)).toBe(false);
    expect(engineShaMatches("ef6d8bc4", pin)).toBe(false);
    expect(engineShaMatches("af50ef84", pin)).toBe(false);
    expect(engineShaMatches("5edfed96", pin)).toBe(false);
    expect(engineShaMatches("9d0b6b61", pin)).toBe(false);
    expect(engineShaMatches("d19f4ca5", pin)).toBe(false);
    expect(engineShaMatches("c8128e51", pin)).toBe(false);
    expect(engineShaMatches("454d5c41", pin)).toBe(false);
    expect(engineShaMatches("29cffe26", pin)).toBe(false);
    expect(engineShaMatches("a42249d6", pin)).toBe(false);
    expect(engineShaMatches("ae7a5172", pin)).toBe(false);
    expect(engineShaMatches("9e376fe8", pin)).toBe(false);
    expect(engineShaMatches("9d308344", pin)).toBe(true);
    expect(engineShaMatches("352a423f", pin)).toBe(false);
  });

  it("refuses the previous recovery pin and other wrong engines", () => {
    const pin = parseExpectedEngineSha(enginePinMarkdown);
    expect(pin).toBe("0292bab5f7ae8ae8598ca1216543e140832d04a1");
    expect(engineShaMatches("0292bab5", pin ?? "")).toBe(true);
    expect(
      engineShaMatches("5e9fb55e798d96e21e47ab55cc14406a49ffada2", pin ?? ""),
    ).toBe(false);
    expect(engineShaMatches("5e9fb55e", pin ?? "")).toBe(false);
    expect(
      engineShaMatches("05baf90efb6aa4d920aa5d088ad878c7667cfa3a", pin ?? ""),
    ).toBe(false);
    expect(engineShaMatches("05baf90e", pin ?? "")).toBe(false);
    expect(
      engineShaMatches("53a626b4ba3461ef44570cec03492e1551424835", pin ?? ""),
    ).toBe(false);
    expect(engineShaMatches("53a626b4", pin ?? "")).toBe(false);
    expect(
      engineShaMatches("8be1613db33c778090a5d34bd1a2316086b4a676", pin ?? ""),
    ).toBe(false);
    expect(
      engineShaMatches("23e1295f4a4ca3995d663518894213602c0ca1c1", pin ?? ""),
    ).toBe(false);
    expect(engineShaMatches("23e1295f", pin ?? "")).toBe(false);
    expect(
      engineShaMatches("fc63404b02ef572bdd672b74f0adc5ea71c2006d", pin ?? ""),
    ).toBe(false);
    expect(engineShaMatches("fc63404b", pin ?? "")).toBe(false);
    expect(engineShaMatches("9d308344", pin ?? "")).toBe(false);
    expect(engineShaMatches("352a423f", pin ?? "")).toBe(false);
    expect(engineShaMatches("feed6490", pin ?? "")).toBe(false);
  });

  it("formats expected vs actual for Generate refuse", () => {
    const identity: EngineIdentity = {
      expectedSha: "9d308344eac2d301031f69de5d7908e55861cfdd",
      actualSha: "5edfed96807c4230176f1137a7f286d5fef3020b",
      loadedRoot: "E:/debug/tippy-runtime/engine",
      canonicalRoot: "E:/streamerstipReact-longform-analysis",
      source: "packaged",
      matches: false,
      refuseMessage: "",
    };
    const prompt = engineMismatchPrompt(identity);
    expect(prompt).toContain("expected: 9d308344");
    expect(prompt).toContain("actual:   5edfed96");
    expect(prompt).toContain("canonical: E:/streamerstipReact-longform-analysis");
    expect(prompt).toContain("source: packaged");
  });

  it("keeps creator mismatch copy free of hashes and paths", () => {
    const identity: EngineIdentity = {
      expectedSha: "0292bab5f7ae8ae8598ca1216543e140832d04a1",
      actualSha: "29340c3be702b5d98c424b8800745e3643491542",
      loadedRoot: "E:/streamerstipReact-phase33-offline-29340c3",
      canonicalRoot: "E:/streamerstipReact-phase33-offline-29340c3",
      source: "env",
      matches: false,
      refuseMessage:
        "Generate refused: loaded engine SHA does not match expected.\nexpected: 0292bab5",
    };
    const message = creatorEngineMismatchMessage(identity);
    expect(message).toContain("Open Settings");
    expect(message).not.toContain("0292bab5");
    expect(message).not.toContain("5e9fb55e");
    expect(message).not.toContain("05baf90e");
    expect(message).not.toContain("53a626b4");
    expect(message).not.toContain("23e1295f");
    expect(message).not.toContain("29340c3");
    expect(message).not.toContain("E:/");
    expect(
      creatorSafeGalleryMessage(
        "MEDIA_ELEMENT_ERROR at E:\\Tippy-Test-Media\\clip.mp4",
      ),
    ).not.toContain("E:\\");
    expect(
      creatorSafeCreatorMessage(
        "open failed at E:\\Tippy-Test-Media\\library.json",
      ),
    ).not.toContain("E:\\");
    expect(creatorSafeCreatorMessage("Trash is empty")).toBe("Trash is empty");
  });
});
