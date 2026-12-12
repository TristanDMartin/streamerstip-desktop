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
  it("pins ENGINE_PIN.md to PR 110 goldens (includes ffc04213 and 4500291c)", () => {
    const actual = parseExpectedEngineSha(enginePinMarkdown);
    expect(actual).toBe("89d3db5ccbc986d9c5d8fce96c3979652ccb7b5d");
    expect(enginePinMarkdown).toContain(
      "ffc04213a24c96c4f35b73e5896e3ae2950f25da",
    );
    expect(enginePinMarkdown).toContain(
      "4500291c8ac61ecdf39273419f87c19f348775ce",
    );
    expect(enginePinMarkdown).toContain(
      "feed6490994824ceeb92cee56e46ae5cffc30abe",
    );
    expect(enginePinMarkdown).toContain("pull/110");
    expect(enginePinMarkdown).toContain("tippy-runtime/engine");
    expect(actual).not.toBe("ffc04213a24c96c4f35b73e5896e3ae2950f25da");
    expect(actual).not.toBe("4500291c8ac61ecdf39273419f87c19f348775ce");
  });

  it("treats a stale junction SHA as a mismatch", () => {
    expect(
      engineShaMatches(
        "feed6490994824ceeb92cee56e46ae5cffc30abe",
        "89d3db5ccbc986d9c5d8fce96c3979652ccb7b5d",
      ),
    ).toBe(false);
    expect(
      engineShaMatches("ffc04213", "89d3db5ccbc986d9c5d8fce96c3979652ccb7b5d"),
    ).toBe(false);
    expect(
      engineShaMatches("4500291c", "89d3db5ccbc986d9c5d8fce96c3979652ccb7b5d"),
    ).toBe(false);
    expect(
      engineShaMatches("89d3db5c", "89d3db5ccbc986d9c5d8fce96c3979652ccb7b5d"),
    ).toBe(true);
  });

  it("formats expected vs actual for Generate refuse", () => {
    const identity: EngineIdentity = {
      expectedSha: "89d3db5ccbc986d9c5d8fce96c3979652ccb7b5d",
      actualSha: "feed6490994824ceeb92cee56e46ae5cffc30abe",
      loadedRoot: "E:/debug/tippy-runtime/engine",
      canonicalRoot: "E:/tippy-vod-guard",
      source: "packaged",
      matches: false,
      refuseMessage: "",
    };
    const prompt = engineMismatchPrompt(identity);
    expect(prompt).toContain("expected: 89d3db5c");
    expect(prompt).toContain("actual:   feed6490");
    expect(prompt).toContain("canonical: E:/tippy-vod-guard");
    expect(prompt).toContain("source: packaged");
  });
});
