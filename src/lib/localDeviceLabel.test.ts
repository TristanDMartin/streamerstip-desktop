import { describe, expect, it } from "vitest";
import {
  normalizeLegacyDeviceLabel,
  savedOnDeviceLabel,
  signedInDeviceLabel,
} from "./localDeviceLabel";

describe("localDeviceLabel", () => {
  it("uses Mac copy on macOS", () => {
    expect(savedOnDeviceLabel("macos")).toBe("Saved on this Mac");
    expect(signedInDeviceLabel("macos")).toBe("Signed in on this Mac");
  });

  it("upgrades legacy PC strings on macOS", () => {
    expect(normalizeLegacyDeviceLabel("Signed in on this PC", "macos")).toBe(
      "Signed in on this Mac",
    );
    expect(normalizeLegacyDeviceLabel("Saved on this PC", "macos")).toBe(
      "Saved on this Mac",
    );
  });
});