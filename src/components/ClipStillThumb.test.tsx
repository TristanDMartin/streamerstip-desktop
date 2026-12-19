import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => `asset://${path}`,
}));

import { defaultAssemblyLayout } from "../lib/exportCompositionSpec";
import {
  galleryThumbnailCacheKey,
  writeCachedGalleryStill,
} from "../lib/galleryThumbnails";
import { ClipStillThumb } from "./ClipStillThumb";

const layout = defaultAssemblyLayout({ layout: "gameplay", facecam: "" });

describe("ClipStillThumb", () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it("shows a cached still after it is written for an unseen clip", () => {
    const cacheKey = galleryThumbnailCacheKey({
      projectId: "proj_unseen_thumb",
      momentId: "clip-unseen-thumb",
      aspect: "vertical",
      startMs: 61_400,
      endMs: 70_900,
      layout: "gameplay",
    });
    const view = render(
      <ClipStillThumb
        stillPath={null}
        layout={layout}
        cacheKey={cacheKey}
        testId="home-thumb-unseen"
      />,
    );
    expect(screen.getByTestId("home-thumb-unseen").textContent).toMatch(
      /Preparing preview/i,
    );
    writeCachedGalleryStill(
      cacheKey,
      "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/",
    );
    view.rerender(
      <ClipStillThumb
        stillPath={null}
        layout={layout}
        cacheKey={cacheKey}
        testId="home-thumb-unseen"
      />,
    );
    expect(screen.getByTestId("home-thumb-unseen").tagName).toBe("IMG");
  });

  it("shows a unique clip still while composition capture continues", () => {
    render(
      <ClipStillThumb
        stillPath="/tmp/clip-unseen.jpg"
        sharedStillPath="/tmp/recording-thumb.png"
        captureSrc="http://127.0.0.1:9/clip.mp4"
        layout={layout}
        cacheKey="home-library:clip-unseen"
        capture
        testId="home-thumb-pending"
      />,
    );
    expect(screen.getByTestId("home-thumb-pending").tagName).toBe("IMG");
    expect(document.querySelector("[data-gallery-capture='true']")).toBeTruthy();
  });

  it("shows Preview unavailable when capture cannot finish", () => {
    render(
      <ClipStillThumb
        stillPath={null}
        layout={layout}
        cacheKey="home-library:clip-failed"
        unavailable
        testId="home-thumb-failed"
      />,
    );
    expect(screen.getByTestId("home-thumb-failed").textContent).toMatch(
      /Preview unavailable/i,
    );
  });
});
