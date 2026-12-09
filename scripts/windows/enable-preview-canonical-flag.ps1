# Enable desktop_vod_intelligence in an ISOLATED Preview data dir only.
# Production / founder defaults unchanged. Requires tippy-runtime readiness first.
[CmdletBinding()]
param(
    [string]$DataDir = (Join-Path $env:LOCALAPPDATA 'Tippy Studio Preview Canonical'),
    [string]$RuntimeRoot = '',
    [string]$PreviewExe = ''
)
$ErrorActionPreference = 'Stop'
$desktop = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not $RuntimeRoot) {
    $RuntimeRoot = Join-Path $desktop 'src-tauri\target\preview\tippy-runtime'
}
if (-not $PreviewExe) {
    $PreviewExe = Join-Path $desktop 'src-tauri\target\preview\tippy-studio-preview.exe'
}
& (Join-Path $PSScriptRoot 'verify-canonical-clean-install.ps1') -RuntimeRoot $RuntimeRoot
if ($LASTEXITCODE) { throw "Readiness verify failed: $LASTEXITCODE" }

$DataDir = [IO.Path]::GetFullPath($DataDir)
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
$flagsPath = Join-Path $DataDir 'flags.json'
$flags = @{
    desktopMultiAgent = $false
    desktopCloudRender = $false
    desktopAutoReframe = $false
    desktopCreatorMemory = $false
    desktopMobileApproval = $false
    desktopOperatorMode = $false
    desktopChatReplay = $false
    desktopVodIntelligence = $true
    streamerstipReactRoot = (Join-Path $RuntimeRoot 'engine')
}
[IO.File]::WriteAllText($flagsPath, ($flags | ConvertTo-Json))
$readyPath = Join-Path $DataDir 'canonical-runtime-ready.json'
$ready = @{
    at = [DateTime]::UtcNow.ToString('o')
    runtimeRoot = $RuntimeRoot
    previewExe = $PreviewExe
    dataDir = $DataDir
    desktopVodIntelligence = $true
    note = 'Isolated Preview only. Production defaults unchanged.'
}
[IO.File]::WriteAllText($readyPath, ($ready | ConvertTo-Json))
Write-Host "Isolated Preview flag enabled: $flagsPath"
Write-Host "Launch with TIPPY_DATA_DIR=$DataDir and tippy-runtime next to Preview."
