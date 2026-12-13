import { describe, expect, it } from "vitest";

import {
  applyLongformProgressEvent,
  emptyLongformProgressView,
  formatFindAiGuardRefusal,
  formatGuardAdmissionDenial,
  formatLongformElapsed,
  formatLongformProgressLabel,
  parseLongformProgressLine,
  shouldUseLongformFindAi,
} from "./longformAnalysisProgress";

describe("longformAnalysisProgress", () => {
  it("routes short Track A fixtures away from longform", () => {
    expect(shouldUseLongformFindAi(30)).toBe(false);
    expect(shouldUseLongformFindAi(43)).toBe(false);
    expect(shouldUseLongformFindAi(44)).toBe(false);
    expect(shouldUseLongformFindAi(150.455)).toBe(false);
    expect(shouldUseLongformFindAi(180)).toBe(false);
    expect(shouldUseLongformFindAi(181)).toBe(true);
    expect(shouldUseLongformFindAi(3600)).toBe(true);
  });

  it("parses sidecar longform progress JSON", () => {
    const event = parseLongformProgressLine(
      `progress longform ${JSON.stringify({
        type: "window_start",
        index: 2,
        total: 5,
        window: { startSec: 86, endSec: 131, coreStartSec: 88, coreEndSec: 131, index: 2 },
      })}`,
    );
    expect(event).toEqual({
      type: "window_start",
      index: 2,
      total: 5,
      window: { startSec: 86, endSec: 131, coreStartSec: 88, coreEndSec: 131, index: 2 },
    });
    expect(parseLongformProgressLine("progress 40 Transcribing")).toBeNull();
  });

  it("tracks window, provider, elapsed, and Guard admission UX", () => {
    const started = 1_000;
    let view = emptyLongformProgressView();
    view = applyLongformProgressEvent(
      view,
      {
        type: "admission",
        decision: {
          level: "high",
          pauseIntensive: true,
          allowIntensiveResume: false,
          reasons: ["resource_pressure"],
          emergencyStop: false,
        },
      },
      started,
      started + 2_000,
    );
    expect(view.admissionDenied).toBe(true);
    expect(view.admissionMessage).toContain("Tippy Guard refused long-form analysis");
    expect(view.elapsedLabel).toBe("2s");

    view = applyLongformProgressEvent(
      emptyLongformProgressView(),
      { type: "window_start", index: 0, total: 3 },
      started,
      started + 65_000,
    );
    view = applyLongformProgressEvent(
      view,
      {
        type: "provider",
        windowIndex: 0,
        provider: { name: "ocr", state: "ran", durationMs: 12 },
      },
      started,
      started + 70_000,
    );
    expect(view.windowIndex).toBe(1);
    expect(view.windowTotal).toBe(3);
    expect(view.provider).toBe("ocr");
    expect(formatLongformProgressLabel(view)).toContain("Window 1/3");
    expect(formatLongformProgressLabel(view)).toContain("ocr (ran)");
    expect(formatLongformElapsed(70_000)).toBe("1m 10s");
  });

  it("maps cancel and resume checkpoint labels", () => {
    let view = applyLongformProgressEvent(
      emptyLongformProgressView(),
      { type: "cancelled", lastCompletedIndex: 1 },
      0,
      5_000,
    );
    expect(view.cancelled).toBe(true);
    expect(view.checkpointLabel).toContain("Paused at window 2");
    view = applyLongformProgressEvent(
      view,
      { type: "resumed", lastCompletedIndex: 1, remaining: 2 },
      0,
      8_000,
    );
    expect(view.cancelled).toBe(false);
    expect(view.stage).toContain("2 windows left");
  });

  it("surfaces guard_refused Find AI errors clearly", () => {
    expect(formatFindAiGuardRefusal("guard_refused:pressure_high")).toContain(
      "Tippy Guard blocked Find AI",
    );
    expect(formatGuardAdmissionDenial({
      level: "critical",
      reasons: ["resource_pressure"],
      emergencyStop: true,
    })).toContain("emergency stop");
    expect(formatFindAiGuardRefusal("sidecar_exit:1")).toBeNull();
  });
});
