[CmdletBinding()]
param(
    [string]$FounderDir,
    [string]$NewName = "tippy-studio-founder.new.exe",
    [string]$LiveName = "tippy-studio-founder.exe"
)
$ErrorActionPreference = "Stop"
$desktop = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
if (-not $FounderDir) {
    $FounderDir = Join-Path $desktop "src-tauri\target\founder"
}
$live = Join-Path $FounderDir $LiveName
$new = Join-Path $FounderDir $NewName
if (-not (Test-Path -LiteralPath $new -PathType Leaf)) {
    throw "Missing redesigned build: $new"
}
$running = Get-Process -Name "tippy-studio-founder" -ErrorAction SilentlyContinue
if ($running) {
    throw "Close Tippy Studio Founder first (still running: PID $($running.Id -join ', ')). Do not force-kill from automation."
}
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backup = Join-Path $FounderDir "tippy-studio-founder.pre-swap-$stamp.exe"
if (Test-Path -LiteralPath $live -PathType Leaf) {
    Copy-Item -LiteralPath $live -Destination $backup -Force
    Write-Host "Backed up live exe to $backup"
}
Copy-Item -LiteralPath $new -Destination $live -Force
Write-Host "Installed redesign to $live"
$launch = Join-Path $desktop "scripts\windows\launch-founder.ps1"
Write-Host "Launch with: powershell -File $launch"
Write-Host "Data dir stays: %LOCALAPPDATA%\Tippy Studio Founder"
