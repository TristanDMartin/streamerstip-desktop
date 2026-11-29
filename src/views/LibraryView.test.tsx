import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../api", () => ({
  listLibrary: vi.fn(async () => ({ folders: [], items: [], memberships: [] })),
  searchLibrary: vi.fn(async () => ({ folders: [], items: [], memberships: [] })),
  createFolder: vi.fn(),
  renameFolder: vi.fn(),
  moveFolder: vi.fn(),
  deleteFolder: vi.fn(),
  addItemToFolder: vi.fn(),
  favoriteItem: vi.fn(),
  trashItem: vi.fn(),
  restoreItem: vi.fn(),
  permanentlyDeleteItem: vi.fn(),
  pickVideo: vi.fn(),
  relinkItem: vi.fn(),
  indexProjectMedia: vi.fn(),
}));

import { LibraryView } from "./LibraryView";

describe("LibraryView", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders the library destination instead of a placeholder", async () => {
    render(<LibraryView />);
    expect(screen.getByTestId("library-view")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Media library" })).toBeTruthy();
    expect(await screen.findByTestId("library-empty")).toBeTruthy();
    expect(screen.getByTestId("library-search")).toBeTruthy();
    expect(screen.getByTestId("library-trash")).toBeTruthy();
  });
});
