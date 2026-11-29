# Phase 01 — Library acceptance (Windows, manual + automated helpers)
# Run from a streamerstip-desktop worktree. Do not enable VOD against founder recordings without explicit operator env.

$ErrorActionPreference = "Stop"

Write-Host "=== Prerequisites (fill PASS/FAIL) ==="
Write-Host "[ ] Rust 1.91+ installed (rustup default or RUSTUP_TOOLCHAIN=1.91.0)"
Write-Host "[ ] Node.js LTS on PATH"
Write-Host "[ ] ffmpeg + ffprobe on PATH"
Write-Host "[ ] This repo cloned; work branch checked out"
Write-Host "[ ] Optional: streamerstipReact at known path for VOD smoke"

$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$AcceptDir = Join-Path $env:TEMP "tippy-phase01-acceptance"
New-Item -ItemType Directory -Force -Path $AcceptDir | Out-Null
$env:TIPPY_DATA_DIR = $AcceptDir
Write-Host "TIPPY_DATA_DIR=$AcceptDir"

Push-Location $RepoRoot
try {
  Write-Host "`n=== Automated (Rust library tests) ==="
  $env:RUSTUP_TOOLCHAIN = "1.91.0"
  cargo test library --manifest-path src-tauri/Cargo.toml
  if ($LASTEXITCODE -ne 0) { throw "cargo test library failed" }

  Write-Host "`n=== Optional headless (from repo root) ==="
  Write-Host "npm run typecheck"
  Write-Host "npm test"

  Write-Host "`n=== Launch UI ==="
  Write-Host "npm run tauri dev"
} finally {
  Pop-Location
}

Write-Host "`n=== Manual UI (Codex engineer: PASS / FAIL / BLOCKED) ==="
@(
  "Create folder",
  "Rename folder",
  "Nest folders",
  "Drag item onto folder",
  "Drag folder onto folder",
  "Move folder via selector",
  "Multi-select (Shift/Ctrl) + bulk favorite",
  "Multi-select + bulk trash",
  "Multi-select + bulk add to folder",
  "Rename library item on card",
  "HTML5 video preview on card (existing file)",
  "Favorites filter in toolbar",
  "Trash / restore",
  "Permanent delete generated-only",
  "Original permanent delete refused",
  "Relink missing file",
  "Restart app — library persists",
  "Export indexes into library"
) | ForEach-Object { Write-Host "[ ] $_ : ______" }

Write-Host "`n=== VOD integration smoke ==="
Write-Host "BLOCKED unless desktopVodIntelligence=true AND TIPPY_STREAMERSTIP_REACT_ROOT is set."
Write-Host "Do NOT run cli preflight against founder recordings from this script."
Write-Host 'Placeholder: node --experimental-strip-types <TIPPY_STREAMERSTIP_REACT_ROOT>\services\tippy-vod-scanner\src\cli.ts preflight'