# Next unified long-form candidate launcher (NOT the frozen 5E656414 founder-hands-on).
# Isolates data dir + pins engine. Rebuild target separately before using a new exe.
[CmdletBinding()]
param(
    [string]$ExePath = (Join-Path $PSScriptRoot '..\..\src-tauri\target-unified-longform-cc9c\release\tippy-desktop.exe'),
    [string]$PinRoot = 'E:\streamerstipReact-df86e-boundary-pin',
    [string]$DataDir = (Join-Path $env:LOCALAPPDATA 'Tippy Studio Unified Longform Candidate')
)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath $ExePath)) {
    throw "Candidate exe not found (rebuild required): $ExePath"
}
if (-not (Test-Path -LiteralPath $PinRoot)) {
    throw "Engine pin not found: $PinRoot"
}
$DataDir = [IO.Path]::GetFullPath($DataDir)
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
$env:TIPPY_STREAMERSTIP_REACT_ROOT = $PinRoot
$env:TIPPY_DATA_DIR = $DataDir
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $DataDir 'webview'
$env:TIPPY_PROFILE = 'unified-longform-candidate'
# Customer auto-admit stays OFF for candidate validation unless explicitly enabled.
Remove-Item Env:TIPPY_GUARD_CUSTOMER_AUTO_ADMIT -ErrorAction SilentlyContinue
Write-Host 'Tippy Studio — unified long-form candidate'
Write-Host "  Exe:  $ExePath"
Write-Host "  Pin:  $PinRoot"
Write-Host "  Data: $DataDir"
Write-Host '  Auto-admit: gated off'
Start-Process -FilePath $ExePath
