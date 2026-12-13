import { describe, expect, it } from "vitest";
import {
  buildLongformPlaybackSession,
  readLongformPlaybackSession,
  reconcileLongformSessionOnReopen,
  writeLongformPlaybackSession,
} from "./longformPlaybackSession";

describe("longformPlaybackSession", () => {
  it("persists and restores source-relative playhead", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    };
    const session = buildLongformPlaybackSession({
      projectId: "proj_a",
      mediaId: "media_a",
      sourceDurationMs: 300_476,
      sourcePlayheadMs: 185_000,
    });
    writeLongformPlaybackSession(storage, session);
    const loaded = readLongformPlaybackSession(storage, "proj_a", "media_a");
    expect(loaded?.sourcePlayheadMs).toBe(185_000);
    expect(loaded?.sourceDurationMs).toBe(300_476);
  });

  it("clamps playhead to probe duration on reopen", () => {
    const session = buildLongformPlaybackSession({
      projectId: "p",
      mediaId: "m",
      sourceDurationMs: 300_476,
      sourcePlayheadMs: 290_000,
    });
    expect(
      reconcileLongformSessionOnReopen({
        session,
        sourceDurationMs: 150_455,
      }),
    ).toEqual({ playheadMs: 150_455, sourceDurationMs: 150_455 });
  });
});
