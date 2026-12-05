import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  bindWindowResizeStability,
  clampPreviewHeight,
  createResizeLoopGuard,
} from "./layoutStability";

describe("layoutStability", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "requestAnimationFrame",
      (cb: FrameRequestCallback) => {
        cb(0);
        return 1;
      },
    );
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("clamps preview heights into the safe band", () => {
    expect(clampPreviewHeight(Number.NaN)).toBe(340);
    expect(clampPreviewHeight(10)).toBe(180);
    expect(clampPreviewHeight(900)).toBe(680);
  });

  it("ignores sub-pixel ResizeObserver thrash", () => {
    const calls: Array<{ width: number; height: number }> = [];
    let observerCb: ResizeObserverCallback = () => undefined;
    class FakeResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        observerCb = cb;
      }
      observe() {
        return undefined;
      }
      disconnect() {
        return undefined;
      }
      unobserve() {
        return undefined;
      }
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    const guard = createResizeLoopGuard({ minDeltaPx: 2, maxEventsPerSecond: 30 });
    const stop = guard.observe(document.createElement("div"), (size) => calls.push(size));
    observerCb(
      [
        {
          contentRect: { width: 100, height: 50 } as DOMRectReadOnly,
          target: document.createElement("div"),
          borderBoxSize: [],
          contentBoxSize: [],
          devicePixelContentBoxSize: [],
        },
      ],
      {} as ResizeObserver,
    );
    observerCb(
      [
        {
          contentRect: { width: 100.4, height: 50.2 } as DOMRectReadOnly,
          target: document.createElement("div"),
          borderBoxSize: [],
          contentBoxSize: [],
          devicePixelContentBoxSize: [],
        },
      ],
      {} as ResizeObserver,
    );
    observerCb(
      [
        {
          contentRect: { width: 140, height: 80 } as DOMRectReadOnly,
          target: document.createElement("div"),
          borderBoxSize: [],
          contentBoxSize: [],
          devicePixelContentBoxSize: [],
        },
      ],
      {} as ResizeObserver,
    );
    expect(calls).toEqual([
      { width: 100, height: 50 },
      { width: 140, height: 80 },
    ]);
    const stats = guard.stats();
    assert.equal(stats.delivered, 2);
    assert.ok(stats.ignored >= 1);
    stop();
  });

  it("marks the document while the window is actively resizing", () => {
    const root = document.documentElement;
    const stop = bindWindowResizeStability({ debounceMs: 20, root });
    window.dispatchEvent(new Event("resize"));
    expect(root.getAttribute("data-resizing")).toBe("1");
    stop();
    expect(root.hasAttribute("data-resizing")).toBe(false);
  });
});
