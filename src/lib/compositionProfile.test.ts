import { expect, it } from "vitest";
import { matchingCompositionProfile, readCompositionProfiles, saveCompositionProfile, sourceGeometry } from "./compositionProfile";
import type { AssemblyLayout, ProbeInfo } from "../types";

const floating = { layout: "floating", facecam: "75,0,25,25" } as AssemblyLayout;

it("keeps separate layout profiles and replaces only a matching source geometry", () => {
  const landscape = saveCompositionProfile([], "1920x1080", floating);
  const both = saveCompositionProfile(landscape, "1080x1920", { ...floating, layout: "blurred" });
  const replaced = saveCompositionProfile(both, "1920x1080", { ...floating, layout: "gaming" });
  expect(matchingCompositionProfile(replaced, "1920x1080")?.settings.layout).toBe("gaming");
  expect(matchingCompositionProfile(replaced, "1080x1920")?.settings.layout).toBe("blurred");
  expect(matchingCompositionProfile(replaced, "1280x720")).toBeUndefined();
  expect(matchingCompositionProfile(replaced, null)).toBeUndefined();
});

it("requires probed geometry and leaves unverified legacy profiles for manual migration", () => {
  expect(sourceGeometry({ width: 1920, height: 1080 } as ProbeInfo)).toBe("1920x1080");
  expect(sourceGeometry({ width: 0, height: 1080 } as ProbeInfo)).toBeNull();
  expect(readCompositionProfiles(JSON.stringify(floating))).toEqual([]);
  expect(readCompositionProfiles("broken-json")).toEqual([]);
});
