[CmdletBinding()]
param(
    [string]$DataDir,
    [string]$ScannerRoot,
    [int]$CdpPort = 9223,
    [switch]$AllowRestart
)
$ErrorActionPreference = 'Stop'
$desktop = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$exe = Join-Path $desktop 'src-tauri\target\debug\tippy-desktop.exe'
if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'Build tippy-desktop.exe first (cargo build --features custom-protocol).' }
if (-not $DataDir) {
    $local = if ($env:LOCALAPPDATA) { $env:LOCALAPPDATA } else { Join-Path $desktop '.tippy-dev-profile' }
    $DataDir = Join-Path $local 'Tippy Studio Dev'
}
if (-not $ScannerRoot) {
    $ScannerRoot = Join-Path (Split-Path $desktop -Parent) 'tippy-vod-codex-integration'
}
if (Test-Path -LiteralPath $ScannerRoot) {
    $ScannerRoot = (Resolve-Path -LiteralPath $ScannerRoot).Path
}
$DataDir = [IO.Path]::GetFullPath($DataDir)
if ($DataDir -match 'Tippy Studio Founder') { throw 'Development launches must not use the Founder profile.' }
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
$env:TIPPY_DATA_DIR = $DataDir
$env:TIPPY_STREAMERSTIP_REACT_ROOT = $ScannerRoot
$env:TIPPY_ALLOW_AUTOMATION_RESTART = if ($AllowRestart) { '1' } else { '0' }
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $DataDir 'webview'
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$CdpPort --remote-allow-origins=*"
$env:HF_HUB_OFFLINE = '1'
$env:TRANSFORMERS_OFFLINE = '1'
Write-Host "Launching Tippy DEVELOPMENT build"
Write-Host "  exe=$exe"
Write-Host "  TIPPY_DATA_DIR=$DataDir"
Write-Host "  CDP=http://127.0.0.1:$CdpPort"
Start-Process -FilePath $exe -PassThru
