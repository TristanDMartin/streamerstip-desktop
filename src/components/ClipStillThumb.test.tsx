import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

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
  afterEach(() => {
    cleanup();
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
});
