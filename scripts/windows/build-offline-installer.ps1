[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$OfflinePayload,
    [Parameter(Mandatory)][string]$OutputDir,
    [string]$ScannerRoot,
    [switch]$StageOnly
)
$ErrorActionPreference = 'Stop'
$desktop = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not $ScannerRoot) { $ScannerRoot = Join-Path (Split-Path $desktop -Parent) 'tippy-vod-codex-integration' }
$ScannerRoot = (Resolve-Path -LiteralPath $ScannerRoot).Path
$payload = (Resolve-Path -LiteralPath $OfflinePayload).Path
$output = [IO.Path]::GetFullPath($OutputDir)
if (Test-Path -LiteralPath $output) { throw 'Choose a new output folder for the installer build.' }
$payloadPrefix = $payload.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
if ($output.StartsWith($payloadPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Choose an output folder outside the offline payload.'
}

foreach ($file in 'bin/node.exe','bin/ffmpeg.exe','bin/ffprobe.exe','python/python.exe','webview2/msedgewebview2.exe','THIRD_PARTY_NOTICES.txt') {
    if (-not (Test-Path -LiteralPath (Join-Path $payload $file) -PathType Leaf)) {
        throw "Offline payload is missing $file."
    }
}

$env:HF_HOME = Join-Path $payload 'models/huggingface'
$env:HUGGINGFACE_HUB_CACHE = Join-Path $env:HF_HOME 'hub'
$env:HF_HUB_OFFLINE = '1'
$env:TRANSFORMERS_OFFLINE = '1'
$pythonCheck = @(
    'import sys',
    'from pathlib import Path',
    'from huggingface_hub import hf_hub_download',
    'from rapidocr_onnxruntime import RapidOCR',
    'from faster_whisper import WhisperModel',
    'from transformers import Qwen3VLForConditionalGeneration, SiglipVisionModel',
    'import torch',
    'root = Path(sys.executable).resolve().parent',
    'if not Path(sys.base_prefix).resolve().is_relative_to(root): raise SystemExit("Python base runtime is outside the portable tree")',
    'for module in ("rapidocr_onnxruntime", "faster_whisper", "transformers", "torch", "huggingface_hub"):',
    '    imported = Path(sys.modules[module].__file__).resolve()',
    '    if not imported.is_relative_to(root): raise SystemExit(f"{module} resolved outside the portable Python tree: {imported}")',
    'RapidOCR()',
    'hf_hub_download("Systran/faster-whisper-small.en", "model.bin", local_files_only=True)',
    'hf_hub_download("google/siglip-base-patch16-224", "model.safetensors", local_files_only=True)',
    'hf_hub_download("Qwen/Qwen3-VL-2B-Instruct", "config.json", revision="89644892e4d85e24eaac8bacfd4f463576704203", local_files_only=True)',
    'hf_hub_download("Qwen/Qwen3-VL-2B-Instruct", "model.safetensors", revision="89644892e4d85e24eaac8bacfd4f463576704203", local_files_only=True)'
) -join [Environment]::NewLine
$pythonCheck | & (Join-Path $payload 'python/python.exe') -I -
if ($LASTEXITCODE) { throw 'Portable Python, OCR or offline model verification failed.' }

$node = Join-Path $payload 'bin/node.exe'
& $node --experimental-strip-types --eval 'process.exit(Number(process.versions.node.split(".")[0]) < 22 ? 1 : 0)'
if ($LASTEXITCODE) { throw 'The offline Node runtime must support TypeScript stripping.' }
$encoders = & (Join-Path $payload 'bin/ffmpeg.exe') -hide_banner -encoders
if ($LASTEXITCODE -ne 0 -or ($encoders -join [Environment]::NewLine) -notmatch '\bh264_mf\b' -or
    ($encoders -join [Environment]::NewLine) -notmatch '\blibx264\b') {
    throw 'The offline FFmpeg build must provide h264_mf and libx264.'
}
& (Join-Path $payload 'bin/ffprobe.exe') -version | Out-Null
if ($LASTEXITCODE) { throw 'The offline FFprobe binary could not start.' }

if (-not $StageOnly) {
    $nsis = Join-Path $env:LOCALAPPDATA 'tauri/NSIS'
    $compiler = Join-Path $nsis 'makensis.exe'
    $plugin = Get-ChildItem -LiteralPath $nsis -Filter 'nsis_tauri_utils.dll' -File -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not (Test-Path -LiteralPath $compiler -PathType Leaf) -or -not $plugin) {
        throw 'The offline Tauri NSIS toolchain is missing. Use -StageOnly until the toolchain is available locally.'
    }
}

$runtime = Join-Path $output 'tippy-runtime'
$engine = Join-Path $runtime 'engine'
New-Item -ItemType Directory -Path $engine -Force | Out-Null
foreach ($entry in 'bin', 'python', 'models', 'THIRD_PARTY_NOTICES.txt') {
    Copy-Item -LiteralPath (Join-Path $payload $entry) -Destination $runtime -Recurse
}
$env:HF_HOME = Join-Path $runtime 'models/huggingface'
$env:HUGGINGFACE_HUB_CACHE = Join-Path $env:HF_HOME 'hub'
$pythonCheck | & (Join-Path $runtime 'python/python.exe') -I -
if ($LASTEXITCODE) { throw 'The staged Python and models could not load after relocation.' }
$node = Join-Path $runtime 'bin/node.exe'
$sourcePaths = @(
    'services/tippy-vod-scanner/src', 'services/tippy-vod-scanner/providers', 'services/tippy-vod-scanner/package.json',
    'services/tippy-media/src', 'services/tippy-media/providers', 'services/tippy-media/package.json', 'contracts/runner', 'lib/tippy'
)
$engineArchive = Join-Path $output 'engine.tar'
& git -C $ScannerRoot archive --format=tar "--output=$engineArchive" HEAD -- @sourcePaths
if ($LASTEXITCODE) { throw 'Could not stage the canonical engine from its local commit.' }
& tar.exe -xf $engineArchive -C $engine
if ($LASTEXITCODE) { throw 'Could not extract the canonical engine.' }
& $node --experimental-strip-types (Join-Path $engine 'services/tippy-vod-scanner/src/cli.ts') help | Out-Null
if ($LASTEXITCODE) { throw 'The staged scanner could not load outside its checkout.' }
if ($StageOnly) { Get-Item -LiteralPath $runtime; exit 0 }

$resources = @{}
$resources[$runtime.Replace('\', '/') + '/'] = 'tippy-runtime/'
$fixedWebView = (Join-Path $payload 'webview2').Replace('\', '/')
$config = Join-Path $output 'windows-bundle.json'
[IO.File]::WriteAllText($config, (@{
    bundle = @{ targets = @('nsis'); resources = $resources; windows = @{
        webviewInstallMode = @{ type = 'fixedRuntime'; path = $fixedWebView }
    } }
} | ConvertTo-Json -Depth 8))
$env:CARGO_NET_OFFLINE = 'true'
Push-Location $desktop
try {
    & npm.cmd run tauri -- build --bundles nsis --config $config
    if ($LASTEXITCODE) { throw 'The local Windows bundle build failed.' }
} finally { Pop-Location }

