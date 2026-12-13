import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  engineMismatchPrompt,
  engineShaMatches,
  parseExpectedEngineSha,
  type EngineIdentity,
} from "./enginePin";

const enginePinMarkdown = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../../ENGINE_PIN.md"),
  "utf8",
);

describe("enginePin", () => {
  it("pins ENGINE_PIN.md to PR 111 longform tip (includes 9d0b6b61 ancestry)", () => {
    const actual = parseExpectedEngineSha(enginePinMarkdown);
    expect(actual).toBe("5edfed96807c4230176f1137a7f286d5fef3020b");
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
    expect(enginePinMarkdown).toContain("pull/111");
    expect(enginePinMarkdown).toContain("tippy-runtime/engine");
    expect(actual).not.toBe("9d0b6b6180882fc799edd2215e4610f3d6e129ca");
    expect(actual).not.toBe("454d5c418fcb243823739b059281d0154cbf1526");
    expect(actual).not.toBe("d170b1d05b0fdf1087abb0fdbea86a1c228acda0");
    expect(actual).not.toBe("ef6d8bc4f970607a4199ce1ce838d3a0abfe24c1");
    expect(actual).not.toBe("89d3db5ccbc986d9c5d8fce96c3979652ccb7b5d");
    expect(actual).not.toBe("ffc04213a24c96c4f35b73e5896e3ae2950f25da");
    expect(actual).not.toBe("4500291c8ac61ecdf39273419f87c19f348775ce");
  });

  it("treats a stale junction SHA as a mismatch", () => {
    const pin = "5edfed96807c4230176f1137a7f286d5fef3020b";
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
    expect(engineShaMatches("9d0b6b61", pin)).toBe(false);
    expect(engineShaMatches("454d5c41", pin)).toBe(false);
    expect(engineShaMatches("5edfed96", pin)).toBe(true);
  });

  it("formats expected vs actual for Generate refuse", () => {
    const identity: EngineIdentity = {
      expectedSha: "5edfed96807c4230176f1137a7f286d5fef3020b",
      actualSha: "9d0b6b6180882fc799edd2215e4610f3d6e129ca",
      loadedRoot: "E:/debug/tippy-runtime/engine",
      canonicalRoot: "E:/streamerstipReact-longform-analysis",
      source: "packaged",
      matches: false,
      refuseMessage: "",
    };
    const prompt = engineMismatchPrompt(identity);
    expect(prompt).toContain("expected: 5edfed96");
    expect(prompt).toContain("actual:   9d0b6b61");
    expect(prompt).toContain("canonical: E:/streamerstipReact-longform-analysis");
    expect(prompt).toContain("source: packaged");
  });
});
