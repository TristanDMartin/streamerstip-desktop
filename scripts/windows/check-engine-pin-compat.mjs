#!/usr/bin/env node
// Pre-build engine compatibility check.
// Refuses a Windows preview compile when ENGINE_PIN.md, the Rust fallback pin,
// and the intended engine SHA disagree. Does not change runtime mismatch refusal.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SHA40 = /^[0-9a-f]{40}$/;
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_DESKTOP_ROOT = resolve(SCRIPT_DIR, "../..");

export function parseExpectedEngineSha(markdown) {
  const match = markdown.match(/`([0-9a-f]{40})`/i);
  return match ? match[1].toLowerCase() : null;
}

export function parseManifestEngineSha(manifest) {
  try {
    const parsed = JSON.parse(manifest);
    return normalizeSha(parsed?.expectedEngineSha);
  } catch {
    return null;
  }
}

export function parseRustFallbackSha(source) {
  const fnStart = source.indexOf("pub fn expected_engine_sha()");
  if (fnStart < 0) {
    return null;
  }
  const fnBody = source.slice(fnStart, fnStart + 400);
  const match = fnBody.match(
    /unwrap_or_else\(\|\|\s*"([0-9a-f]{40})"\.into\(\)\)/i,
  );
  return match ? match[1].toLowerCase() : null;
}

export function normalizeSha(value) {
  const sha = String(value ?? "")
    .trim()
    .toLowerCase();
  return SHA40.test(sha) ? sha : null;
}

function readGitDir(engineRoot) {
  const gitPath = join(engineRoot, ".git");
  if (!existsSync(gitPath)) {
    return null;
  }
  try {
    const text = readFileSync(gitPath, "utf8");
    const dir = text.startsWith("gitdir:") ? text.slice("gitdir:".length).trim() : "";
    if (!dir) {
      return gitPath;
    }
    return isAbsolute(dir) ? dir : resolve(engineRoot, dir);
  } catch {
    return gitPath;
  }
}

function readGitHeadFile(gitDir) {
  const headPath = join(gitDir, "HEAD");
  if (!existsSync(headPath)) {
    return null;
  }
  const head = readFileSync(headPath, "utf8").trim();
  if (head.startsWith("ref: ")) {
    const refPath = join(gitDir, head.slice("ref: ".length));
    if (existsSync(refPath)) {
      return normalizeSha(readFileSync(refPath, "utf8"));
    }
    const commonPath = join(gitDir, "commondir");
    if (!existsSync(commonPath)) {
      return null;
    }
    const common = readFileSync(commonPath, "utf8").trim();
    const commonDir = isAbsolute(common) ? common : resolve(gitDir, common);
    const commonRef = join(commonDir, head.slice("ref: ".length));
    if (!existsSync(commonRef)) {
      return null;
    }
    return normalizeSha(readFileSync(commonRef, "utf8"));
  }
  return normalizeSha(head);
}

export function readIntendedEngineSha(engineRoot) {
  if (!engineRoot) {
    return null;
  }
  const gitDir = readGitDir(engineRoot);
  const fromFiles = gitDir ? readGitHeadFile(gitDir) : null;
  if (fromFiles) {
    return fromFiles;
  }
  const result = spawnSync("git", ["-C", engineRoot, "rev-parse", "HEAD"], {
    encoding: "utf8",
  });
  if (result.status !== 0) {
    return null;
  }
  return normalizeSha(result.stdout);
}

export function checkEnginePinCompat({
  desktopRoot = DEFAULT_DESKTOP_ROOT,
  engineRoot = "",
  intendedEngineSha = "",
  packagedRuntime = "",
  ci = false,
} = {}) {
  const pinPath = join(desktopRoot, "ENGINE_PIN.md");
  const rustPath = join(desktopRoot, "src-tauri", "src", "engine_pin.rs");
  const manifestPath = join(desktopRoot, "engine-version.json");
  if (!existsSync(manifestPath)) {
    return fail(`engine-version.json missing: ${manifestPath}`);
  }
  if (!existsSync(pinPath)) {
    return fail(`ENGINE_PIN.md missing: ${pinPath}`);
  }
  if (!existsSync(rustPath)) {
    return fail(`Rust engine pin missing: ${rustPath}`);
  }
  const manifestSha = parseManifestEngineSha(readFileSync(manifestPath, "utf8"));
  const markdownSha = parseExpectedEngineSha(readFileSync(pinPath, "utf8"));
  const rustFallbackSha = parseRustFallbackSha(readFileSync(rustPath, "utf8"));
  const declaredSha = intendedEngineSha
    ? normalizeSha(intendedEngineSha)
    : null;
  const loadedSha = engineRoot ? readIntendedEngineSha(engineRoot) : null;
  const packagedSha = packagedRuntime
    ? readIntendedEngineSha(join(packagedRuntime, "engine"))
    : null;
  const intendedSha = declaredSha ?? loadedSha ?? (ci ? manifestSha : null);
  if (!manifestSha) {
    return fail("engine-version.json has no 40-char expectedEngineSha");
  }
  if (!markdownSha) {
    return fail("ENGINE_PIN.md has no 40-char SHA");
  }
  if (!rustFallbackSha) {
    return fail("Rust fallback pin has no 40-char SHA");
  }
  if (manifestSha !== markdownSha || manifestSha !== rustFallbackSha) {
    return fail(
      [
        "Engine pin compatibility check failed before compile.",
        `engine-version.json: ${manifestSha}`,
        `ENGINE_PIN.md:     ${markdownSha}`,
        `Rust fallback:     ${rustFallbackSha}`,
      ].join("\n"),
    );
  }
  if (packagedRuntime && !packagedSha) {
    return fail(`Packaged runtime engine SHA is unreadable at ${packagedRuntime}`);
  }
  if (packagedSha && packagedSha !== manifestSha) {
    return fail(
      `Packaged runtime engine ${packagedSha} does not match embedded pin ${manifestSha}`,
    );
  }
  if (intendedEngineSha && !declaredSha) {
    return fail(`Intended engine SHA is not a 40-char SHA: ${intendedEngineSha}`);
  }
  if (engineRoot && !loadedSha) {
    return fail(`Intended engine SHA is unreadable at ${engineRoot}`);
  }
  if (!intendedSha) {
    return fail(
      "Intended engine SHA is missing. Set TIPPY_STREAMERSTIP_REACT_ROOT or pass -EngineRoot / -IntendedEngineSha.",
    );
  }
  if (declaredSha && loadedSha && declaredSha !== loadedSha) {
    return fail(
      `Intended engine SHA ${declaredSha} does not match loaded engine ${loadedSha} at ${engineRoot}`,
    );
  }
  if (markdownSha !== rustFallbackSha || markdownSha !== intendedSha) {
    return fail(
      [
        "Engine pin compatibility check failed before compile.",
        `engine-version.json: ${manifestSha}`,
        `ENGINE_PIN.md:     ${markdownSha}`,
        `Rust fallback:     ${rustFallbackSha}`,
        `Intended engine:   ${intendedSha}`,
      ].join("\n"),
    );
  }
  return {
    ok: true,
    markdownSha,
    rustFallbackSha,
    intendedSha,
    message: `Engine pin compatibility OK: ${markdownSha}`,
  };
}

function fail(message) {
  return {
    ok: false,
    markdownSha: null,
    rustFallbackSha: null,
    intendedSha: null,
    message,
  };
}

function readArg(argv, name) {
  const index = argv.indexOf(name);
  if (index < 0 || index + 1 >= argv.length) {
    return "";
  }
  return argv[index + 1];
}

function main(argv) {
  const desktopRoot = readArg(argv, "--desktop-root") || DEFAULT_DESKTOP_ROOT;
  const engineRoot =
    readArg(argv, "--engine-root") ||
    process.env.TIPPY_STREAMERSTIP_REACT_ROOT ||
    "";
  const intendedEngineSha = readArg(argv, "--intended-engine-sha");
  const packagedRuntime = readArg(argv, "--packaged-runtime");
  const ci = argv.includes("--ci");
  const result = checkEnginePinCompat({
    desktopRoot,
    engineRoot,
    intendedEngineSha,
    packagedRuntime,
    ci,
  });
  if (!result.ok) {
    console.error(result.message);
    process.exit(1);
  }
  console.log(result.message);
}

const invokedDirectly =
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main(process.argv.slice(2));
}
