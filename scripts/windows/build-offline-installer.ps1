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

foreach ($file in 'bin/node.exe','bin/ffmpeg.exe','bin/ffprobe.exe','python/speech/python.exe','python/ocr/python.exe','python/vision/python.exe') {
    if (-not (Test-Path -LiteralPath (Join-Path $payload $file) -PathType Leaf)) {
        throw "Offline payload is missing $file."
    }
}

function Test-PythonProviders([string]$root) {
    $env:HF_HOME = Join-Path $root 'models/huggingface'
    $env:HF_HUB_CACHE = Join-Path $env:HF_HOME 'hub'
    $env:HUGGINGFACE_HUB_CACHE = $env:HF_HUB_CACHE
    $env:HF_HUB_OFFLINE = '1'
    $env:TRANSFORMERS_OFFLINE = '1'
    $common = @(
        'import sys',
        'from pathlib import Path',
        'root = Path(sys.executable).resolve().parent',
        'if not Path(sys.base_prefix).resolve().is_relative_to(root): raise SystemExit("Python base runtime is outside the portable tree")',
        'def require_local(module):',
        '    if not Path(module.__file__).resolve().is_relative_to(root): raise SystemExit(f"{module.__name__} resolved outside portable Python")'
    )
    $checks = @{
        speech = @(
            'import faster_whisper',
            'require_local(faster_whisper)',
            'from huggingface_hub import hf_hub_download',
            'hf_hub_download("Systran/faster-whisper-small.en", "model.bin", local_files_only=True)'
        )
        ocr = @(
            'import rapidocr_onnxruntime',
            'require_local(rapidocr_onnxruntime)',
            'rapidocr_onnxruntime.RapidOCR()'
        )
        vision = @(
            'import torch, transformers',
            'require_local(torch)',
            'require_local(transformers)',
            'from transformers import Qwen3VLForConditionalGeneration, SiglipVisionModel',
            'from huggingface_hub import hf_hub_download',
            'hf_hub_download("google/siglip-base-patch16-224", "model.safetensors", local_files_only=True)',
            'hf_hub_download("Qwen/Qwen3-VL-2B-Instruct", "model.safetensors", revision="89644892e4d85e24eaac8bacfd4f463576704203", local_files_only=True)'
        )
    }
    foreach ($provider in 'speech','ocr','vision') {
        ($common + $checks[$provider]) -join [Environment]::NewLine | & (Join-Path $root "python/$provider/python.exe") -I -
        if ($LASTEXITCODE) { throw "Offline Python verification failed for $provider under $root." }
    }
}
Test-PythonProviders $payload

$node = Join-Path $payload 'bin/node.exe'
& $node --experimental-strip-types --eval 'process.exit(parseInt(process.versions.node,10) < 22 ? 1 : 0)'
if ($LASTEXITCODE) { throw 'The offline Node runtime must support TypeScript stripping.' }
$encoders = & (Join-Path $payload 'bin/ffmpeg.exe') -hide_banner -encoders
if ($LASTEXITCODE -ne 0 -or ($encoders -join [Environment]::NewLine) -notmatch '\bh264_mf\b' -or
    ($encoders -join [Environment]::NewLine) -notmatch '\blibx264\b') {
    throw 'The offline FFmpeg build must provide h264_mf and libx264.'
}
& (Join-Path $payload 'bin/ffprobe.exe') -version | Out-Null
if ($LASTEXITCODE) { throw 'The offline FFprobe binary could not start.' }

if (-not $StageOnly) {
    if (-not (Test-Path -LiteralPath (Join-Path $payload 'THIRD_PARTY_NOTICES.txt') -PathType Leaf)) {
        throw 'The installer requires reviewed third-party redistribution notices.'
    }
    $nsis = Join-Path $env:LOCALAPPDATA 'tauri/NSIS'
    $plugin = 'Plugins/x86-unicode/additional/nsis_tauri_utils.dll'
    # Match the installed Tauri CLI's offline cache requirements before invoking it.
    $requiredNsisFiles = @(
        'makensis.exe','Bin/makensis.exe','Stubs/lzma-x86-unicode','Stubs/lzma_solid-x86-unicode',
        $plugin,'Include/MUI2.nsh','Include/FileFunc.nsh','Include/x64.nsh','Include/nsDialogs.nsh',
        'Include/WinMessages.nsh','Include/Win/COM.nsh','Include/Win/Propkey.nsh','Include/Win/RestartManager.nsh'
    )
    $missing = $requiredNsisFiles | Where-Object { -not (Test-Path -LiteralPath (Join-Path $nsis $_) -PathType Leaf) }
    if ($missing) { throw "Offline Tauri NSIS cache is incomplete: $($missing -join ', '). Use -StageOnly to stage the engine." }
    if ((Get-FileHash -Algorithm SHA1 -LiteralPath (Join-Path $nsis $plugin)).Hash -ne '75197FEE3C6A814FE035788D1C34EAD39349B860') {
        throw 'Offline Tauri NSIS plugin does not match the version pinned by the local Tauri CLI.'
    }
    if (-not (Test-Path -LiteralPath (Join-Path $payload 'webview2/msedgewebview2.exe') -PathType Leaf)) {
        throw 'The offline payload lacks the extracted Fixed Version x64 WebView2 redistributable.'
    }
}

$runtime = Join-Path $output 'tippy-runtime'
$engine = Join-Path $runtime 'engine'
New-Item -ItemType Directory -Path $engine -Force | Out-Null
foreach ($entry in 'bin', 'python', 'models') {
    & robocopy.exe (Join-Path $payload $entry) (Join-Path $runtime $entry) /E /XJ /R:1 /W:1 /NP /NFL /NDL /NJH /NJS | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "Could not stage $entry from the offline payload." }
}
# Scout/Shorts whisper.cpp path (optional in older payloads; preferred when present).
$whisperCli = Join-Path $runtime 'bin\whisper-cli.exe'
$whisperModel = Join-Path $runtime 'models\whisper\ggml-tiny.en.bin'
if (-not (Test-Path -LiteralPath $whisperCli -PathType Leaf)) {
    $hostCli = Join-Path $env:USERPROFILE '.local\bin\whisper-cli.exe'
    if (Test-Path -LiteralPath $hostCli -PathType Leaf) {
        Copy-Item -LiteralPath $hostCli -Destination $whisperCli -Force
        Get-ChildItem -LiteralPath (Split-Path $hostCli) -Filter 'whisper*.dll' -ErrorAction SilentlyContinue |
            ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $runtime 'bin' $_.Name) -Force }
        Get-ChildItem -LiteralPath (Split-Path $hostCli) -Filter 'ggml*.dll' -ErrorAction SilentlyContinue |
            ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $runtime 'bin' $_.Name) -Force }
    }
}
if (-not (Test-Path -LiteralPath $whisperModel -PathType Leaf)) {
    $hostModel = Join-Path $env:USERPROFILE '.local\share\tippy\ggml-tiny.en.bin'
    if (Test-Path -LiteralPath $hostModel -PathType Leaf) {
        New-Item -ItemType Directory -Force -Path (Split-Path $whisperModel) | Out-Null
        Copy-Item -LiteralPath $hostModel -Destination $whisperModel -Force
    }
}
if ((Test-Path -LiteralPath $whisperCli -PathType Leaf) -and (Test-Path -LiteralPath $whisperModel -PathType Leaf)) {
    Write-Host "Staged Scout whisper-cli + ggml-tiny.en.bin into tippy-runtime."
} else {
    Write-Warning "tippy-runtime is missing whisper-cli/ggml model. Scout transcription will fail closed until setup-dev.ps1 -Install (or payload) provides them."
}
$node = Join-Path $runtime 'bin/node.exe'
if (Test-Path -LiteralPath (Join-Path $payload 'THIRD_PARTY_NOTICES.txt')) {
    Copy-Item -LiteralPath (Join-Path $payload 'THIRD_PARTY_NOTICES.txt') -Destination $runtime
}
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
Test-PythonProviders $runtime
if ($StageOnly) { Get-Item -LiteralPath $runtime; exit 0 }

# Avoid compressing a multi-gigabyte runtime into the stock NSIS executable.
$embeddedBytes = ((Get-ChildItem -LiteralPath $runtime,(Join-Path $payload 'webview2') -Recurse -File |
    Measure-Object Length -Sum).Sum)
if ($embeddedBytes -ge 2GB) {
    throw "The staged payload is $embeddedBytes bytes. The stock NSIS executable cannot be used for this full payload. Keep the staged runtime separate for the offline provisioning flow."
}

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

