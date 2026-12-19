# Isolated Preview executable for idle native Windows testing.
# Does NOT touch the founder build. No intensive analysis.
# Output: src-tauri/target/preview/tippy-studio-preview.exe

[CmdletBinding()]
param(
    [string]$OutputName = "tippy-studio-preview.exe",
    [string]$EngineRoot = $env:TIPPY_STREAMERSTIP_REACT_ROOT,
    [string]$IntendedEngineSha = ""
)
$ErrorActionPreference = "Stop"
$desktop = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $desktop

Write-Host "Checking engine pin compatibility before compile..."
$pinCheck = Join-Path $PSScriptRoot "check-engine-pin-compat.mjs"
$pinArgs = @($pinCheck, "--desktop-root", $desktop)
if ($EngineRoot) { $pinArgs += @("--engine-root", $EngineRoot) }
if ($IntendedEngineSha) { $pinArgs += @("--intended-engine-sha", $IntendedEngineSha) }
node @pinArgs
if ($LASTEXITCODE -ne 0) {
  throw "Engine pin compatibility check failed. Preview build refused before compile."
}

Write-Host "Building Tippy Preview (idle verification only)..."
npm run build
if ($LASTEXITCODE -ne 0) { throw "Frontend build failed." }

Push-Location (Join-Path $desktop "src-tauri")
cargo +1.91.0 build --features custom-protocol
if ($LASTEXITCODE -ne 0) { throw "Rust build failed." }
Pop-Location

$src = Join-Path $desktop "src-tauri\target\debug\tippy-desktop.exe"
$previewDir = Join-Path $desktop "src-tauri\target\preview"
New-Item -ItemType Directory -Force -Path $previewDir | Out-Null
$dst = Join-Path $previewDir $OutputName
Copy-Item -LiteralPath $src -Destination $dst -Force
# Automatic Whisper via tippy-runtime next to Preview (no ~/.local dependence).
$runtime = Join-Path $previewDir "tippy-runtime"
& (Join-Path $PSScriptRoot "provision-whisper-runtime.ps1") -RuntimeRoot $runtime
if ($LASTEXITCODE) { throw "Preview whisper runtime provision failed: $LASTEXITCODE" }
& (Join-Path $PSScriptRoot "provision-canonical-runtime.ps1") -RuntimeRoot $runtime
if ($LASTEXITCODE) { throw "Preview canonical runtime provision failed: $LASTEXITCODE" }
Write-Host "Preview build ready: $dst"
Write-Host "Whisper runtime: $(Join-Path $runtime 'bin\whisper-cli.exe')"
node $pinCheck --desktop-root $desktop --packaged-runtime $runtime
if ($LASTEXITCODE -ne 0) {
  throw "Packaged runtime engine pin does not match the embedded engine-version.json pin."
}
Write-Host "Canonical tippy-runtime staged (speech/ocr/vision + engine junctions)."
Write-Host "Founder app untouched. Launch with launch-preview-idle.ps1 only after Codex safety readiness."
