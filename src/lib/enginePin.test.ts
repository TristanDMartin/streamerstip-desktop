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
  it("pins ENGINE_PIN.md to PR 110 edge tip (includes 89d3db5c, ffc04213, 4500291c)", () => {
    const actual = parseExpectedEngineSha(enginePinMarkdown);
    expect(actual).toBe("d170b1d05b0fdf1087abb0fdbea86a1c228acda0");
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
    expect(enginePinMarkdown).toContain("pull/110");
    expect(enginePinMarkdown).toContain("tippy-runtime/engine");
    expect(actual).not.toBe("ef6d8bc4f970607a4199ce1ce838d3a0abfe24c1");
    expect(actual).not.toBe("89d3db5ccbc986d9c5d8fce96c3979652ccb7b5d");
    expect(actual).not.toBe("ffc04213a24c96c4f35b73e5896e3ae2950f25da");
    expect(actual).not.toBe("4500291c8ac61ecdf39273419f87c19f348775ce");
  });

  it("treats a stale junction SHA as a mismatch", () => {
    const pin = "d170b1d05b0fdf1087abb0fdbea86a1c228acda0";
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
    expect(engineShaMatches("3328e2e1", pin)).toBe(false);
    expect(engineShaMatches("d170b1d0", pin)).toBe(true);
  });

  it("formats expected vs actual for Generate refuse", () => {
    const identity: EngineIdentity = {
      expectedSha: "d170b1d05b0fdf1087abb0fdbea86a1c228acda0",
      actualSha: "89d3db5ccbc986d9c5d8fce96c3979652ccb7b5d",
      loadedRoot: "E:/debug/tippy-runtime/engine",
      canonicalRoot: "E:/tippy-vod-guard",
      source: "packaged",
      matches: false,
      refuseMessage: "",
    };
    const prompt = engineMismatchPrompt(identity);
    expect(prompt).toContain("expected: d170b1d0");
    expect(prompt).toContain("actual:   89d3db5c");
    expect(prompt).toContain("canonical: E:/tippy-vod-guard");
    expect(prompt).toContain("source: packaged");
  });
});
