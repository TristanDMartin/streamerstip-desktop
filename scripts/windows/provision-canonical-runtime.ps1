# Stage canonical VOD intelligence providers into an existing tippy-runtime tree.
# Reuses tippy-vod-tools + Hugging Face hub caches + scanner checkout.
# No new package manager, no model downloads when caches exist.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$RuntimeRoot,
    [string]$ToolsRoot = 'E:\tippy-vod-tools',
    # Pinned Guard-track engine checkout (streamerstipReact PR tippy-guard-scanner-p0).
    [string]$ScannerRoot = 'E:\tippy-vod-guard',
    [string]$ExpectedEngineSha = '8ed05a12d64781f146fe07b39170d21fc5a8f65d',
    [string]$HfHub = (Join-Path $env:USERPROFILE '.cache\huggingface\hub'),
    [switch]$NoWhisper
)
$ErrorActionPreference = 'Stop'
$runtime = [IO.Path]::GetFullPath($RuntimeRoot)
$ToolsRoot = (Resolve-Path -LiteralPath $ToolsRoot).Path
$ScannerRoot = (Resolve-Path -LiteralPath $ScannerRoot).Path
$engineSha = (git -C $ScannerRoot rev-parse HEAD).Trim()
if ($ExpectedEngineSha -and $engineSha -ne $ExpectedEngineSha) {
    throw "Engine SHA mismatch: $ScannerRoot is $engineSha (want $ExpectedEngineSha). Checkout the pinned revision before provisioning."
}
if (-not (Test-Path -LiteralPath $HfHub -PathType Container)) {
    throw "Hugging Face hub cache missing: $HfHub (reuse required; no download in this script)"
}

New-Item -ItemType Directory -Force -Path $runtime | Out-Null
if (-not $NoWhisper) {
    & (Join-Path $PSScriptRoot 'provision-whisper-runtime.ps1') -RuntimeRoot $runtime
    if ($LASTEXITCODE) { throw "Whisper provision failed: $LASTEXITCODE" }
}

function Set-Junction([string]$Link, [string]$Target) {
    if (-not (Test-Path -LiteralPath $Target)) { throw "Missing target for junction: $Target" }
    if (Test-Path -LiteralPath $Link) {
        $item = Get-Item -LiteralPath $Link -Force
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            cmd.exe /c "rmdir `"$Link`"" | Out-Null
        } else {
            throw "Refusing to replace non-junction path: $Link"
        }
    }
    New-Item -ItemType Directory -Force -Path (Split-Path $Link) | Out-Null
    New-Item -ItemType Junction -Path $Link -Target $Target | Out-Null
}

# Match packaged_runtime layout: python/<provider>/Scripts/python.exe (venv junction).
$providers = @{
    speech = (Join-Path $ToolsRoot '.venv')
    ocr    = (Join-Path $ToolsRoot 'ocr-cpu')
    vision = (Join-Path $ToolsRoot 'vision')
}
foreach ($pair in $providers.GetEnumerator()) {
    $py = Join-Path $pair.Value 'Scripts\python.exe'
    if (-not (Test-Path -LiteralPath $py -PathType Leaf)) {
        throw "Approved tools provider missing: $py"
    }
    Set-Junction (Join-Path $runtime "python\$($pair.Key)") $pair.Value
}

# Engine checkout (scanner + Director workers). Junction avoids duplicating node_modules.
Set-Junction (Join-Path $runtime 'engine') $ScannerRoot
$cli = Join-Path $runtime 'engine\services\tippy-vod-scanner\src\cli.ts'
$director = Join-Path $runtime 'engine\services\tippy-vod-scanner\src\desktopDirector.ts'
if (-not (Test-Path -LiteralPath $cli -PathType Leaf)) { throw "Staged engine missing cli.ts" }
if (-not (Test-Path -LiteralPath $director -PathType Leaf)) { throw "Staged engine missing desktopDirector.ts" }

# Reuse HF hub (no duplicate model downloads).
$hfHome = Join-Path $runtime 'models\huggingface'
New-Item -ItemType Directory -Force -Path $hfHome | Out-Null
Set-Junction (Join-Path $hfHome 'hub') $HfHub

$requiredModels = @(
    'models--Systran--faster-whisper-small.en',
    'models--google--siglip-base-patch16-224',
    'models--Qwen--Qwen3-VL-2B-Instruct'
)
foreach ($model in $requiredModels) {
    $path = Join-Path $HfHub $model
    if (-not (Test-Path -LiteralPath $path -PathType Container)) {
        throw "Required model cache missing (no download): $path"
    }
}

# Optional host media tools into tippy-runtime/bin when absent (reuse PATH installs).
$bin = Join-Path $runtime 'bin'
New-Item -ItemType Directory -Force -Path $bin | Out-Null
foreach ($name in 'node.exe', 'ffmpeg.exe', 'ffprobe.exe') {
    $dest = Join-Path $bin $name
    if (Test-Path -LiteralPath $dest -PathType Leaf) { continue }
    $cmd = Get-Command $name -ErrorAction SilentlyContinue
    if ($cmd) { Copy-Item -LiteralPath $cmd.Source -Destination $dest -Force }
}

Write-Host "Canonical runtime staged under $runtime"
Write-Host "  speech=$($providers.speech)"
Write-Host "  ocr=$($providers.ocr)"
Write-Host "  vision=$($providers.vision)"
Write-Host "  engine=$ScannerRoot"
Write-Host "  hf_hub=$HfHub"
