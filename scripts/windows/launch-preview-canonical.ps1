# Isolated Preview launch with canonical tippy-runtime + desktop_vod_intelligence.
# Streaming Safe. No recording analysis unless separately approved.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$previewDir = Join-Path $root 'src-tauri\target\preview'
$exe = Join-Path $previewDir 'tippy-studio-preview.exe'
$runtime = Join-Path $previewDir 'tippy-runtime'
if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) {
    throw "Preview executable missing. Run scripts/windows/build-preview-idle.ps1 first."
}
& (Join-Path $PSScriptRoot 'enable-preview-canonical-flag.ps1') -RuntimeRoot $runtime -PreviewExe $exe
if ($LASTEXITCODE) { throw "Canonical enable failed: $LASTEXITCODE" }

$env:TIPPY_SAFE_STARTUP = '1'
# Session-scoped Guard admission for canonical (does not rewrite production flags).
$env:TIPPY_CANONICAL_SESSION_AUTHORIZE = '1'
$env:TIPPY_RESOURCE_PROFILE = 'streaming_safe'
$env:TIPPY_PARALLEL_LIMIT = '1'
$env:TIPPY_FFMPEG_THREADS = '1'
$env:TIPPY_GUARD_SIMULATE = '0'
$env:TIPPY_PACKAGED_RUNTIME = $runtime
$env:TIPPY_STREAMERSTIP_REACT_ROOT = Join-Path $runtime 'engine'
$env:TIPPY_FASTER_WHISPER_PYTHON = Join-Path $runtime 'python\speech\Scripts\python.exe'
$env:TIPPY_OCR_PYTHON = Join-Path $runtime 'python\ocr\Scripts\python.exe'
$env:TIPPY_VISION_PYTHON = Join-Path $runtime 'python\vision\Scripts\python.exe'
# faster-whisper = HF/CT2 id; whisper.cpp ggml is CPP-only (never TIPPY_WHISPER_MODEL).
$env:TIPPY_WHISPER_MODEL = 'Systran/faster-whisper-small.en'
$env:TIPPY_WHISPER_CPP_MODEL = Join-Path $runtime 'models\whisper\ggml-tiny.en.bin'
$env:HF_HOME = Join-Path $runtime 'models\huggingface'
$env:HUGGINGFACE_HUB_CACHE = Join-Path $env:HF_HOME 'hub'
$env:HF_HUB_CACHE = $env:HUGGINGFACE_HUB_CACHE
$env:HF_HUB_OFFLINE = '1'
$env:TRANSFORMERS_OFFLINE = '1'
$env:Path = "$(Join-Path $runtime 'bin');$env:Path"
$data = Join-Path $env:LOCALAPPDATA 'Tippy Studio Preview Canonical'
$env:TIPPY_DATA_DIR = $data
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $data 'webview'

Write-Host "Launching Tippy Preview CANONICAL (isolated)."
Write-Host "  exe=$exe"
Write-Host "  TIPPY_DATA_DIR=$data"
Write-Host "  desktop_vod_intelligence=on (isolated flags.json)"
Write-Host "  Guard simulate=OFF · Streaming Safe · parallel=1"
Write-Host "NOT authorized here: recording analysis, heavyweight inference, render, T4."
Start-Process -FilePath $exe -WorkingDirectory $previewDir
