import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => `asset://${path}`,
}));

vi.mock("../api", () => ({
  exportScannerEncounter: vi.fn(async () => undefined),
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
  renameLibraryItem: vi.fn(),
  revealLibraryAsset: vi.fn(async () => undefined),
}));

import { listLibrary } from "../api";
import { LibraryView } from "./LibraryView";


afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function exercise(catalog: Awaited<ReturnType<typeof listLibrary>>, expected: number, offline = false) {
  vi.mocked(listLibrary).mockResolvedValue(catalog);
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  const view = render(<LibraryView highlights />);
  await screen.findByTestId("library-grid");
  const seen = new Set<string>();
  const cards = () => Array.from(document.querySelectorAll(".library-card"));
  const players = () => Array.from(document.querySelectorAll("video"));
  for (let page = 0; page < Math.ceil(expected / 24); page++) {
    expect(cards().length).toBeLessThanOrEqual(24);
    cards().forEach(card => seen.add(card.getAttribute("data-testid")!));
    expect(players()).toHaveLength(0);
    if (offline) {
      expect(screen.getAllByTestId("library-heavy-offline")).toHaveLength(cards().length);
      expect(document.querySelectorAll(".library-play")).toHaveLength(0);
    } else if (page === 0 || page === Math.ceil(expected / 24) - 1) {
      const choices = document.querySelectorAll(".library-play");
      fireEvent.click(choices[0]);
      const first = players()[0];
      expect(first.hasAttribute("src")).toBe(true);
      fireEvent.loadedMetadata(first);
      fireEvent.click(choices[1]);
      expect(players()).toHaveLength(1);
      expect(first.hasAttribute("src")).toBe(false);
      const active = players()[0];
      const layout = screen.getAllByLabelText("Director layout")[1] as HTMLSelectElement;
      {
        for (const value of ["gameplay", "full", "gameplay"]) {
          fireEvent.change(layout, { target: { value } });
          expect(layout.value).toBe(value);
          expect(players()[0]).toBe(active);
          expect(players()).toHaveLength(1);
        }
      }
    }
    const next = screen.getByText("Next");
    if (next.hasAttribute("disabled")) break;
    const old = players()[0];
    fireEvent.click(next);
    if (old) expect(old.hasAttribute("src")).toBe(false);
  }
  expect(seen.size).toBe(expected);
  const last = players()[0];
  view.unmount();
  if (offline) expect(last).toBeUndefined();
  else expect(last.hasAttribute("src")).toBe(false);
  expect(players()).toHaveLength(0);
  render(<LibraryView highlights />);
  await screen.findByTestId("library-grid");
  expect(players()).toHaveLength(0);
}

it("bounds the grid and decoder count across a thousand moments", async () => {
  const items = Array.from({length: 1000}, (_, n) => ({
    id: "encounter:" + n, kind: "encounter", sourcePath: "/test/sample.mp4", sizeBytes: 500000,
    title: "Moment " + n, durationMs: 5000, createdAt: "2026-01-01", missing: false,
    encounter: { id: String(n), startSec: n * 20, endSec: n * 20 + 5,
      outcome: "needs-review", reason: "test", evidenceTimeline: [] }
  }));
  await exercise({items, folders: [], memberships: []} as unknown as Awaited<ReturnType<typeof listLibrary>>, 1000);
}, 30000);

it.skipIf(!process.env.TIPPY_METADATA || !process.env.TIPPY_ROWS)("pages through the preserved job without loading media", async () => {
  const { readFileSync } = await import("node:fs");
  const catalog = JSON.parse(readFileSync(process.env.TIPPY_METADATA!, "utf8"));
  const tw60 = process.env.TIPPY_FIXTURE_ID === "TW60";
  if (tw60) {
    expect(catalog.items.filter((x: {kind:string})=>x.kind==="export")).toHaveLength(2);
  }
  await exercise(catalog, tw60 ? 284 : 137, tw60);
  cleanup();
  const raw = JSON.parse(readFileSync(process.env.TIPPY_ROWS!, "utf8"));
  expect(raw.rows).toHaveLength(tw60 ? 641 : 234);
  const sample = catalog.items.find((x: { encounter?: unknown }) => x.encounter);
  const items = raw.rows.map((row: { id: string; startSec: number; endSec: number }) => ({
    ...sample, id: "encounter:" + row.id, encounterId: row.id,
    encounter: { ...sample.encounter, ...row },
    durationMs: Math.round((row.endSec - row.startSec) * 1000),
  }));
  vi.mocked(listLibrary).mockResolvedValue({...catalog, items});
  render(<LibraryView highlights />);
  await screen.findByTestId("library-grid");
  expect(document.querySelectorAll(".library-card").length).toBeLessThanOrEqual(24);
  expect(document.querySelectorAll("video")).toHaveLength(0);
}, 30000);
