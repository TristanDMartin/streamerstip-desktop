import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

import {
  checkEnginePinCompat,
  parseRustFallbackSha,
} from "../../scripts/windows/check-engine-pin-compat.mjs";

const MATCHING_SHA = "23e1295f4a4ca3995d663518894213602c0ca1c1";
const STALE_SHA = "fc63404b02ef572bdd672b74f0adc5ea71c2006d";

function writeGitHead(root: string, sha: string): void {
  const git = join(root, ".git");
  mkdirSync(git, { recursive: true });
  writeFileSync(join(git, "HEAD"), `${sha}\n`);
}

function writeDesktopFixture(options: {
  markdownSha: string;
  rustSha: string;
}): string {
  const root = mkdtempSync(join(tmpdir(), "tippy-pin-compat-"));
  mkdirSync(join(root, "src-tauri", "src"), { recursive: true });
  writeFileSync(
    join(root, "ENGINE_PIN.md"),
    `| **Commit SHA** | \`${options.markdownSha}\` |\n`,
  );
  writeFileSync(
    join(root, "src-tauri", "src", "engine_pin.rs"),
    [
      "pub fn expected_engine_sha() -> String {",
      "    parse_expected_engine_sha(ENGINE_PIN_MD)",
      `        .unwrap_or_else(|| "${options.rustSha}".into())`,
      "}",
      "",
    ].join("\n"),
  );
  return root;
}

describe("check-engine-pin-compat", () => {
  it("parses the Rust fallback pin from expected_engine_sha", () => {
    const source = [
      "pub fn expected_engine_sha() -> String {",
      "    parse_expected_engine_sha(ENGINE_PIN_MD)",
      `        .unwrap_or_else(|| "${MATCHING_SHA}".into())`,
      "}",
    ].join("\n");
    expect(parseRustFallbackSha(source)).toBe(MATCHING_SHA);
  });

  it("passes when markdown, Rust fallback, and intended engine agree", () => {
    const desktopRoot = writeDesktopFixture({
      markdownSha: MATCHING_SHA,
      rustSha: MATCHING_SHA,
    });
    const engineRoot = mkdtempSync(join(tmpdir(), "tippy-pin-engine-"));
    writeGitHead(engineRoot, MATCHING_SHA);
    const actual = checkEnginePinCompat({ desktopRoot, engineRoot });
    expect(actual.ok).toBe(true);
    expect(actual.intendedSha).toBe(MATCHING_SHA);
  });

  it("fails before compile when the intended engine is the previous pin", () => {
    const desktopRoot = writeDesktopFixture({
      markdownSha: MATCHING_SHA,
      rustSha: MATCHING_SHA,
    });
    const engineRoot = mkdtempSync(join(tmpdir(), "tippy-pin-stale-"));
    writeGitHead(engineRoot, STALE_SHA);
    const actual = checkEnginePinCompat({ desktopRoot, engineRoot });
    expect(actual.ok).toBe(false);
    expect(actual.message).toContain("Engine pin compatibility check failed");
    expect(actual.message).toContain(STALE_SHA);
  });

  it("fails when ENGINE_PIN.md and the Rust fallback disagree", () => {
    const desktopRoot = writeDesktopFixture({
      markdownSha: MATCHING_SHA,
      rustSha: STALE_SHA,
    });
    const actual = checkEnginePinCompat({
      desktopRoot,
      intendedEngineSha: MATCHING_SHA,
    });
    expect(actual.ok).toBe(false);
    expect(actual.message).toContain(STALE_SHA);
  });

  it("fails when the intended engine SHA is missing", () => {
    const desktopRoot = writeDesktopFixture({
      markdownSha: MATCHING_SHA,
      rustSha: MATCHING_SHA,
    });
    const actual = checkEnginePinCompat({ desktopRoot });
    expect(actual.ok).toBe(false);
    expect(actual.message).toContain("Intended engine SHA is missing");
  });

  it("refuses the current tree when ENGINE_PIN, fallback, and a stale engine disagree", () => {
    const engineRoot = mkdtempSync(join(tmpdir(), "tippy-pin-live-stale-"));
    writeGitHead(engineRoot, STALE_SHA);
    const result = spawnSync(
      process.execPath,
      [
        join(
          process.cwd(),
          "scripts/windows/check-engine-pin-compat.mjs",
        ),
        "--engine-root",
        engineRoot,
      ],
      { encoding: "utf8" },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Engine pin compatibility check failed");
  });
});
