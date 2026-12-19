import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const MATCHING_SHA = "0292bab5f7ae8ae8598ca1216543e140832d04a1";
const STALE_SHA = "23e1295f4a4ca3995d663518894213602c0ca1c1";
const PREVIOUS_OVERLAY_SHA = "5e9fb55e798d96e21e47ab55cc14406a49ffada2";
const PREVIOUS_PERSIST_SHA = "05baf90efb6aa4d920aa5d088ad878c7667cfa3a";
const PREVIOUS_FREEZE_SHA = "53a626b4ba3461ef44570cec03492e1551424835";
const FROZEN_PARENT_SHA = "8be1613db33c778090a5d34bd1a2316086b4a676";
const CHECKER_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "check-engine-pin-compat.mjs",
);

type PinCompatResult = {
  ok: boolean;
  markdownSha: string | null;
  rustFallbackSha: string | null;
  intendedSha: string | null;
  message: string;
};

function callCheckerExport<T>(exportName: string, args: unknown[]): T {
  const checkerUrl = pathToFileURL(CHECKER_PATH).href;
  const script = [
    `const checker = await import(${JSON.stringify(checkerUrl)});`,
    `const result = checker[${JSON.stringify(exportName)}](...${JSON.stringify(args)});`,
    "process.stdout.write(JSON.stringify(result ?? null));",
  ].join("\n");
  const run = spawnSync(
    process.execPath,
    ["--input-type=module", "--eval", script],
    { encoding: "utf8" },
  );
  if (run.status !== 0) {
    throw new Error(run.stderr || `checker ${exportName} failed`);
  }
  return JSON.parse(run.stdout) as T;
}

function checkEnginePinCompat(options: {
  desktopRoot?: string;
  engineRoot?: string;
  intendedEngineSha?: string;
}): PinCompatResult {
  return callCheckerExport("checkEnginePinCompat", [options]);
}

function parseRustFallbackSha(source: string): string | null {
  return callCheckerExport("parseRustFallbackSha", [source]);
}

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
    join(root, "engine-version.json"),
    `${JSON.stringify({ expectedEngineSha: options.markdownSha })}\n`,
  );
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

  it("fails before compile when the intended engine is the previous overlay pin", () => {
    const desktopRoot = writeDesktopFixture({
      markdownSha: MATCHING_SHA,
      rustSha: MATCHING_SHA,
    });
    const engineRoot = mkdtempSync(join(tmpdir(), "tippy-pin-previous-overlay-"));
    writeGitHead(engineRoot, PREVIOUS_OVERLAY_SHA);
    const actual = checkEnginePinCompat({ desktopRoot, engineRoot });
    expect(actual.ok).toBe(false);
    expect(actual.message).toContain(PREVIOUS_OVERLAY_SHA);
  });

  it("fails before compile when the intended engine is the previous persist pin", () => {
    const desktopRoot = writeDesktopFixture({
      markdownSha: MATCHING_SHA,
      rustSha: MATCHING_SHA,
    });
    const engineRoot = mkdtempSync(join(tmpdir(), "tippy-pin-previous-persist-"));
    writeGitHead(engineRoot, PREVIOUS_PERSIST_SHA);
    const actual = checkEnginePinCompat({ desktopRoot, engineRoot });
    expect(actual.ok).toBe(false);
    expect(actual.message).toContain(PREVIOUS_PERSIST_SHA);
  });

  it("fails before compile when the intended engine is the previous freeze pin", () => {
    const desktopRoot = writeDesktopFixture({
      markdownSha: MATCHING_SHA,
      rustSha: MATCHING_SHA,
    });
    const engineRoot = mkdtempSync(join(tmpdir(), "tippy-pin-previous-freeze-"));
    writeGitHead(engineRoot, PREVIOUS_FREEZE_SHA);
    const actual = checkEnginePinCompat({ desktopRoot, engineRoot });
    expect(actual.ok).toBe(false);
    expect(actual.message).toContain(PREVIOUS_FREEZE_SHA);
  });

  it("fails before compile when the intended engine is the frozen parent SHA", () => {
    const desktopRoot = writeDesktopFixture({
      markdownSha: MATCHING_SHA,
      rustSha: MATCHING_SHA,
    });
    const engineRoot = mkdtempSync(join(tmpdir(), "tippy-pin-parent-"));
    writeGitHead(engineRoot, FROZEN_PARENT_SHA);
    const actual = checkEnginePinCompat({ desktopRoot, engineRoot });
    expect(actual.ok).toBe(false);
    expect(actual.message).toContain(FROZEN_PARENT_SHA);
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

  it("passes CI manifest agreement without an engine checkout", () => {
    const desktopRoot = writeDesktopFixture({
      markdownSha: MATCHING_SHA,
      rustSha: MATCHING_SHA,
    });
    const actual = checkEnginePinCompat({ desktopRoot, ci: true });
    expect(actual.ok).toBe(true);
    expect(actual.intendedSha).toBe(MATCHING_SHA);
  });

  it("fails when the packaged runtime engine does not match the embedded pin", () => {
    const desktopRoot = writeDesktopFixture({
      markdownSha: MATCHING_SHA,
      rustSha: MATCHING_SHA,
    });
    const packagedRuntime = mkdtempSync(join(tmpdir(), "tippy-pin-packaged-"));
    const engineRoot = join(packagedRuntime, "engine");
    mkdirSync(engineRoot, { recursive: true });
    writeGitHead(engineRoot, STALE_SHA);
    const actual = checkEnginePinCompat({
      desktopRoot,
      intendedEngineSha: MATCHING_SHA,
      packagedRuntime,
    });
    expect(actual.ok).toBe(false);
    expect(actual.message).toContain("Packaged runtime engine");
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
      [CHECKER_PATH, "--engine-root", engineRoot],
      { encoding: "utf8" },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Engine pin compatibility check failed");
  });
});
