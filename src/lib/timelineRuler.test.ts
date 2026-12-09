import { describe, expect, it } from "vitest";

import { timelineRulerMarks } from "./timelineRuler";

describe("timelineRulerMarks", () => {
  it("returns zero for empty timelines", () => {
    expect(timelineRulerMarks(0, 100)).toEqual([0]);
  });

  it("places the last mark on the real duration", () => {
    const marks = timelineRulerMarks(120_000, 100);
    expect(marks[0]).toBe(0);
    expect(marks[marks.length - 1]).toBe(120_000);
    expect(marks.length).toBeGreaterThan(2);
  });

  it("uses finer ticks when zoomed in", () => {
    const wide = timelineRulerMarks(120_000, 100);
    const tight = timelineRulerMarks(120_000, 400);
    expect(tight.length).toBeGreaterThan(wide.length);
  });
});
