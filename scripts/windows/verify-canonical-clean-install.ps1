# Isolated clean-install check: tippy-runtime canonical providers only.
# Import-only smoke — does not load model weights into GPU/RAM under pressure.
# No recording analysis.
[CmdletBinding()]
param(
    [string]$RuntimeRoot = ''
)
$ErrorActionPreference = 'Stop'
$desktop = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not $RuntimeRoot) {
    $RuntimeRoot = Join-Path $desktop 'src-tauri\target\preview\tippy-runtime'
}
$runtime = [IO.Path]::GetFullPath($RuntimeRoot)

& (Join-Path $PSScriptRoot 'provision-canonical-runtime.ps1') -RuntimeRoot $runtime
if ($LASTEXITCODE) { throw "canonical provision failed: $LASTEXITCODE" }

# Strip developer PATH / tippy-vod-tools so resolution must come from tippy-runtime.
$cleanPath = @(
    (Join-Path $runtime 'bin'),
    "$env:SystemRoot\System32",
    "$env:SystemRoot",
    "$env:SystemRoot\System32\Wbem"
) -join ';'
$env:Path = $cleanPath
Remove-Item Env:TIPPY_FASTER_WHISPER_PYTHON -ErrorAction SilentlyContinue
Remove-Item Env:TIPPY_OCR_PYTHON -ErrorAction SilentlyContinue
Remove-Item Env:TIPPY_VISION_PYTHON -ErrorAction SilentlyContinue
Remove-Item Env:TIPPY_STREAMERSTIP_REACT_ROOT -ErrorAction SilentlyContinue

$speech = Join-Path $runtime 'python\speech\Scripts\python.exe'
$ocr = Join-Path $runtime 'python\ocr\Scripts\python.exe'
$vision = Join-Path $runtime 'python\vision\Scripts\python.exe'
$cli = Join-Path $runtime 'engine\services\tippy-vod-scanner\src\cli.ts'
$director = Join-Path $runtime 'engine\services\tippy-vod-scanner\src\desktopDirector.ts'
$whisperCli = Join-Path $runtime 'bin\whisper-cli.exe'
$hfHub = Join-Path $runtime 'models\huggingface\hub'

foreach ($path in @($speech, $ocr, $vision, $cli, $director, $whisperCli, $hfHub)) {
    if (-not (Test-Path -LiteralPath $path)) { throw "Missing staged path: $path" }
}

$env:HF_HOME = Join-Path $runtime 'models\huggingface'
$env:HUGGINGFACE_HUB_CACHE = $hfHub
$env:HF_HUB_CACHE = $hfHub
$env:HF_HUB_OFFLINE = '1'
$env:TRANSFORMERS_OFFLINE = '1'

# Import-only: prove modules resolve from the staged interpreters. Do not construct models.
$speechCheck = @'
import faster_whisper, importlib.metadata as m
print("faster-whisper", m.version("faster-whisper"))
'@
$ocrCheck = @'
import rapidocr_onnxruntime, importlib.metadata as m
print("rapidocr-onnxruntime", m.version("rapidocr-onnxruntime"))
'@
$visionCheck = @'
import torch, transformers, importlib.metadata as m
from transformers import Qwen3VLForConditionalGeneration, SiglipVisionModel
assert Qwen3VLForConditionalGeneration is not None
assert SiglipVisionModel is not None
print("torch", m.version("torch"))
print("transformers", m.version("transformers"))
'@

$speechCheck | & $speech -I -
if ($LASTEXITCODE) { throw "speech import smoke failed" }
$ocrCheck | & $ocr -I -
if ($LASTEXITCODE) { throw "ocr import smoke failed" }
$visionCheck | & $vision -I -
if ($LASTEXITCODE) { throw "vision import smoke failed" }

# Model weights present on disk (offline) — do not load.
foreach ($model in 'models--Systran--faster-whisper-small.en','models--google--siglip-base-patch16-224','models--Qwen--Qwen3-VL-2B-Instruct') {
    $dir = Join-Path $hfHub $model
    if (-not (Test-Path -LiteralPath $dir -PathType Container)) { throw "Model cache missing under runtime hub: $model" }
}

$node = Join-Path $runtime 'bin\node.exe'
if (-not (Test-Path -LiteralPath $node -PathType Leaf)) {
    $nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $nodeCmd) { throw 'node.exe missing from tippy-runtime/bin and clean PATH' }
    $node = $nodeCmd.Source
}
& $node --experimental-strip-types $cli help | Out-Null
if ($LASTEXITCODE) { throw "scanner cli help failed under staged engine" }

Write-Host "PASS clean-install canonical providers via tippy-runtime only ($runtime)"
