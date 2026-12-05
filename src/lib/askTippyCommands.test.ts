import { describe, expect, it } from "vitest";
import { interpretAskTippyCommand, messageForAskTippyCommand } from "./askTippyCommands";

describe("askTippyCommands", () => {
  it("blocks publish phrasing and prepares planner safely", () => {
    expect(interpretAskTippyCommand("publish this now").kind).toBe("publish_blocked");
    expect(interpretAskTippyCommand("prepare planner drafts").kind).toBe("prepare_planner");
    expect(messageForAskTippyCommand({ kind: "publish_blocked" })).toMatch(/will not post/i);
  });

  it("routes highlight and composition requests", () => {
    expect(interpretAskTippyCommand("find my best highlights").kind).toBe("find_highlights");
    expect(interpretAskTippyCommand("adjust webcam framing").kind).toBe("adjust_composition");
    expect(interpretAskTippyCommand("improve this clip").kind).toBe("improve_clip");
  });
});
