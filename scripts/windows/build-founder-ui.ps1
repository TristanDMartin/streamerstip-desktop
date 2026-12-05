[CmdletBinding()]
param(
    [string]$OutputName = "tippy-studio-founder.new.exe"
)
$ErrorActionPreference = "Stop"
$desktop = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $desktop
Write-Host "Building bundled frontend..."
npm run build
if ($LASTEXITCODE -ne 0) { throw "Frontend build failed." }
Write-Host "Building Tippy with custom-protocol..."
Push-Location (Join-Path $desktop "src-tauri")
cargo +1.91.0 build --features custom-protocol
if ($LASTEXITCODE -ne 0) { throw "Rust build failed." }
Pop-Location
$src = Join-Path $desktop "src-tauri\target\debug\tippy-desktop.exe"
$founderDir = "E:\streamerstip-desktop-codex\src-tauri\target\founder"
New-Item -ItemType Directory -Force -Path $founderDir | Out-Null
$dst = Join-Path $founderDir $OutputName
Copy-Item -LiteralPath $src -Destination $dst -Force
Write-Host "UI founder build ready: $dst"
Write-Host "Active founder PID must stay untouched. Use swap-founder-ui.ps1 after Tristan closes the app."
