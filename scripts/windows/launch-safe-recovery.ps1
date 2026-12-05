# Conservative Tippy Studio launch for post-incident Windows recovery.
# Does not stress the machine. Disables intensive automatic processing at startup.
# Native Windows testing must stay incremental after diagnostics are reviewed.

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$founderDir = Join-Path $root "src-tauri\target\founder"
$exe = Join-Path $founderDir "tippy-studio-founder.exe"
if (-not (Test-Path $exe)) {
  $exe = Join-Path $root "src-tauri\target\release\tippy-desktop.exe"
}
if (-not (Test-Path $exe)) {
  throw "No Tippy executable found. Build the founder or release binary first."
}

$env:TIPPY_SAFE_STARTUP = "1"
$env:TIPPY_RESOURCE_PROFILE = "lightweight"
$env:TIPPY_PARALLEL_LIMIT = "1"
$env:TIPPY_FFMPEG_THREADS = "1"
$env:TIPPY_ALLOW_AUTOMATION_RESTART = $null
Remove-Item Env:TIPPY_ALLOW_AUTOMATION_RESTART -ErrorAction SilentlyContinue

$data = Join-Path $env:LOCALAPPDATA "Tippy Studio Safe Recovery"
New-Item -ItemType Directory -Force -Path $data | Out-Null
$env:TIPPY_DATA_DIR = $data

Write-Host "Launching Tippy in safe recovery mode."
Write-Host "Profile: Lightweight · parallel=1 · ffmpeg threads=1 · VOD intelligence off"
Write-Host "Data: $data"
Write-Host "Do not run heavy analysis or render jobs until diagnostics are reviewed."

Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe)
