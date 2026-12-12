import { describe, expect, it } from "vitest";
import {
  loopbackVideoUrl,
  needsLoopbackPlaybackPrep,
  pathWithinDataDir,
  videoPlaybackSrc,
} from "./mediaPlaybackUrl";

describe("mediaPlaybackUrl", () => {
  it("detects paths under the app data directory", () => {
    const root = "C:\\Users\\Gaming\\AppData\\Local\\Tippy Data";
    expect(pathWithinDataDir(root, `${root}\\imports\\clip.mp4`)).toBe(true);
    expect(pathWithinDataDir(root, "E:\\Tippy-Test-Media\\t3.mp4")).toBe(false);
  });

  it("builds loopback video URLs when preview origin is set", () => {
    const url = loopbackVideoUrl(
      "http://127.0.0.1:57058",
      "E:\\media\\t3.mp4",
    );
    expect(url).toContain("http://127.0.0.1:57058/v/");
    expect(url).toContain(encodeURIComponent("E:\\media\\t3.mp4"));
  });

  it("prefers loopback over asset URLs when origin is present", () => {
    const url = videoPlaybackSrc(
      "http://127.0.0.1:57058",
      "C:\\data\\imports\\a.mp4",
    );
    expect(url.startsWith("http://127.0.0.1:57058/v/")).toBe(true);
  });

  it("flags external sources for playback prep before loopback serve", () => {
    const dataDir = "C:\\Users\\Gaming\\AppData\\Local\\Tippy";
    expect(
      needsLoopbackPlaybackPrep(
        "http://127.0.0.1:1",
        dataDir,
        `${dataDir}\\playback\\x.mp4`,
      ),
    ).toBe(false);
    expect(
      needsLoopbackPlaybackPrep(
        "http://127.0.0.1:1",
        dataDir,
        "E:\\outside.mp4",
      ),
    ).toBe(true);
  });
});