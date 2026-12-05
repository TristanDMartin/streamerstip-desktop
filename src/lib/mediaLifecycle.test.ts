import { describe, expect, it, vi } from "vitest";

import { boundPreviewDimension, releaseMediaElement } from "./mediaLifecycle";

describe("mediaLifecycle", () => {
  it("bounds preview dimensions", () => {
    expect(boundPreviewDimension(3840, 1920)).toBe(1920);
    expect(boundPreviewDimension(0, 1920)).toBe(0);
    expect(boundPreviewDimension(Number.NaN, 1920)).toBe(0);
  });

  it("releases media element sources on cleanup", () => {
    const pause = vi.fn();
    const load = vi.fn();
    const removeAttribute = vi.fn();
    const video = {
      pause,
      load,
      removeAttribute,
      firstChild: null,
      removeChild: vi.fn(),
    } as unknown as HTMLMediaElement;
    releaseMediaElement(video);
    expect(pause).toHaveBeenCalledOnce();
    expect(removeAttribute).toHaveBeenCalledWith("src");
    expect(removeAttribute).toHaveBeenCalledWith("srcObject");
    expect(load).toHaveBeenCalledOnce();
  });
});
