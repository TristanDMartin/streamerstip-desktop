# Idle-only Tippy Preview launch for native Windows Guard/UI verification.
# No recording analysis, no intensive rendering, founder app untouched.

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$previewDir = Join-Path $root "src-tauri\target\preview"
$exe = Join-Path $previewDir "tippy-studio-preview.exe"
if (-not (Test-Path $exe)) {
  throw "Preview executable missing. Run scripts/windows/build-preview-idle.ps1 first."
}

$env:TIPPY_SAFE_STARTUP = "1"
$env:TIPPY_RESOURCE_PROFILE = "streaming_safe"
$env:TIPPY_PARALLEL_LIMIT = "1"
$env:TIPPY_FFMPEG_THREADS = "1"
$env:TIPPY_T1_AUTOMATION = "1"
$env:TIPPY_GUARD_SIMULATE = "1"
Remove-Item Env:TIPPY_ALLOW_AUTOMATION_RESTART -ErrorAction SilentlyContinue

# Reuse existing whisper.cpp layout from setup-dev / tippy-runtime (no new installer).
$localBin = Join-Path $env:USERPROFILE ".local\bin"
if (Test-Path -LiteralPath $localBin) { $env:Path = "$localBin;$env:Path" }
$runtimeRoot = Join-Path (Split-Path $exe) "tippy-runtime"
if (Test-Path -LiteralPath (Join-Path $runtimeRoot "bin")) {
  $env:Path = "$(Join-Path $runtimeRoot 'bin');$env:Path"
  $env:TIPPY_PACKAGED_RUNTIME = $runtimeRoot
}
if (-not $env:TIPPY_WHISPER_MODEL) {
  $modelCandidates = @(
    (Join-Path $runtimeRoot "models\whisper\ggml-tiny.en.bin"),
    (Join-Path $env:USERPROFILE ".local\share\tippy\ggml-tiny.en.bin")
  )
  foreach ($candidate in $modelCandidates) {
    if (Test-Path -LiteralPath $candidate -PathType Leaf) {
      $env:TIPPY_WHISPER_MODEL = $candidate
      break
    }
  }
}

$data = Join-Path $env:LOCALAPPDATA "Tippy Studio Preview Idle"
New-Item -ItemType Directory -Force -Path $data | Out-Null
$env:TIPPY_DATA_DIR = $data

Write-Host "Launching Tippy Preview for IDLE verification only."
Write-Host "Allowed now: open app, resize window, Tippy Guard status, Activity Center idle."
Write-Host "NOT allowed: recording analysis, Whisper/OCR, Director render, stress tests."
Write-Host "Profile: Streaming Safe · parallel=1 · ffmpeg threads=1 · safe startup · T1 automation · Guard simulate"
Write-Host "Data: $data"
if ($env:TIPPY_WHISPER_MODEL) { Write-Host "Whisper model: $($env:TIPPY_WHISPER_MODEL)" }
Write-Host "Founder executable must stay closed / untouched."

Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe)
