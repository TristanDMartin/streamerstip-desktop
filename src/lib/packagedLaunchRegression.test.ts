import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

describe("packagedLaunchRegression", () => {
  it("defaults to custom-protocol so debug binaries embed dist without Vite", () => {
    const cargo = readFileSync(join(repoRoot, "src-tauri", "Cargo.toml"), "utf8");
    expect(cargo).toMatch(/default\s*=\s*\[\s*"custom-protocol"\s*\]/);
  });

  it("declares bundled frontendDist for packaged launches", () => {
    const conf = JSON.parse(
      readFileSync(join(repoRoot, "src-tauri", "tauri.conf.json"), "utf8"),
    ) as { build: { frontendDist: string; devUrl: string } };
    expect(conf.build.frontendDist).toBe("../dist");
    expect(conf.build.devUrl).toContain("localhost:1420");
  });
});