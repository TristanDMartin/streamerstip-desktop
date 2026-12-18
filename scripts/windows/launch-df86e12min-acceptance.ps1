# Next-session launcher template (NOT the frozen founder-hands-on folder).
# Sets isolated data dir + engine pin. Rebuild required before use with a new exe.
[CmdletBinding()]
param(
    [string]$ExePath = (Join-Path $PSScriptRoot '..\..\src-tauri\target-df86e-12min-cc9c\founder-hands-on\tippy-studio-12min-acceptance.exe'),
    [string]$PinRoot = 'E:\streamerstipReact-df86e-boundary-pin',
    [string]$DataDir = (Join-Path $env:LOCALAPPDATA 'Tippy Studio Unified Acceptance DF86e12min')
)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath $ExePath)) { throw "Exe not found: $ExePath" }
if (-not (Test-Path -LiteralPath $PinRoot)) { throw "Engine pin not found: $PinRoot" }
$DataDir = [IO.Path]::GetFullPath($DataDir)
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
$env:TIPPY_STREAMERSTIP_REACT_ROOT = $PinRoot
$env:TIPPY_DATA_DIR = $DataDir
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $DataDir 'webview'
Write-Host "Launching Tippy acceptance"
Write-Host "  Exe:  $ExePath"
Write-Host "  Pin:  $PinRoot"
Write-Host "  Data: $DataDir"
Start-Process -FilePath $ExePath
