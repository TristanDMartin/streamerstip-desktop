# Lightweight PREFLIGHT before canonical T3. No recording import.
# Verifies exe/commit, effective flags (post SAFE_STARTUP + session auth),
# selected engine=canonical, deps, and Guard admission — then exits.
$ErrorActionPreference = 'Stop'
$desktop = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$expectedCommit = $null
$commit = (git -C $desktop rev-parse --short HEAD).Trim()
$full = (git -C $desktop rev-parse HEAD).Trim()
$exe = Join-Path $desktop 'src-tauri\target\preview\tippy-studio-preview.exe'
$runtime = Join-Path (Split-Path $exe) 'tippy-runtime'
if (-not (Test-Path -LiteralPath $exe)) { throw "Preview exe missing: $exe" }
$sha = (Get-FileHash $exe -Algorithm SHA256).Hash
Write-Host "preflight commit=$commit full=$full"
Write-Host "preflight exe sha256=$sha"
$hub = Join-Path $runtime 'models\huggingface\hub'
foreach ($pair in @(
  @{ name = 'faster-whisper-python'; path = (Join-Path $runtime 'python\speech\Scripts\python.exe') },
  @{ name = 'rapidocr-python'; path = (Join-Path $runtime 'python\ocr\Scripts\python.exe') },
  @{ name = 'vision-python'; path = (Join-Path $runtime 'python\vision\Scripts\python.exe') },
  @{ name = 'scanner-cli'; path = (Join-Path $runtime 'engine\services\tippy-vod-scanner\src\cli.ts') },
  @{ name = 'director-worker'; path = (Join-Path $runtime 'engine\services\tippy-vod-scanner\src\desktopDirector.ts') },
  @{ name = 'faster-whisper-model'; path = (Join-Path $hub 'models--Systran--faster-whisper-small.en') },
  @{ name = 'siglip-model'; path = (Join-Path $hub 'models--google--siglip-base-patch16-224') },
  @{ name = 'qwen3-vl-model'; path = (Join-Path $hub 'models--Qwen--Qwen3-VL-2B-Instruct') }
)) {
  if (-not (Test-Path -LiteralPath $pair.path)) {
    throw "PREFLIGHT FAIL blocked:component=$($pair.name) missing path=$($pair.path)"
  }
}
# Metadata-only import checks (no inference / no audio).
$speechPy = Join-Path $runtime 'python\speech\Scripts\python.exe'
$ocrPy = Join-Path $runtime 'python\ocr\Scripts\python.exe'
$visionPy = Join-Path $runtime 'python\vision\Scripts\python.exe'
$prevEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
& $speechPy -c "import faster_whisper; print('faster-whisper-ok')" | Out-Host
if ($LASTEXITCODE -ne 0) { $ErrorActionPreference = $prevEap; throw 'PREFLIGHT FAIL blocked:component=faster-whisper-python import faster_whisper failed' }
& $ocrPy -c "print('ocr-python-ok')" | Out-Host
if ($LASTEXITCODE -ne 0) { $ErrorActionPreference = $prevEap; throw 'PREFLIGHT FAIL blocked:component=rapidocr-python interpreter not runnable' }
& $visionPy -c "print('vision-python-ok')" | Out-Host
if ($LASTEXITCODE -ne 0) { $ErrorActionPreference = $prevEap; throw 'PREFLIGHT FAIL blocked:component=vision-python interpreter not runnable' }
$ErrorActionPreference = $prevEap

$data = Join-Path $env:LOCALAPPDATA 'Tippy Studio Preview Canonical Preflight'
if (Test-Path $data) { Remove-Item -Recurse -Force $data }
New-Item -ItemType Directory -Force -Path $data | Out-Null
@{
  schemaVersion = 1; profile = 'streaming_safe'; crashRecovery = $false; emergencyActive = $false
  uncleanExitCount = 0; restartLoopBlocked = $false; lastIssue = $null; lastEmergencyAt = $null
  pressureLevel = 'normal'; updatedAt = (Get-Date).ToUniversalTime().ToString('o')
} | ConvertTo-Json | Set-Content (Join-Path $data 'tippy-guard-state.json') -Encoding utf8
@{
  streamerstipReactRoot = (Join-Path $runtime 'engine')
  desktopVodIntelligence = $true
  desktopOperatorMode = $false; desktopAutoReframe = $false; desktopMultiAgent = $false
  desktopCreatorMemory = $false; desktopCloudRender = $false; desktopChatReplay = $false
  desktopMobileApproval = $false
} | ConvertTo-Json | Set-Content (Join-Path $data 'flags.json') -Encoding utf8

Get-Process tippy-studio-preview -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep 1

$system32 = Join-Path $env:WINDIR 'System32'
$ffmpegDir = Split-Path (Get-Command ffmpeg.exe -ErrorAction Stop).Source
$env:Path = "$(Join-Path $runtime 'bin');$ffmpegDir;$system32"
$env:TIPPY_PACKAGED_RUNTIME = $runtime
$env:TIPPY_STREAMERSTIP_REACT_ROOT = Join-Path $runtime 'engine'
$env:TIPPY_FASTER_WHISPER_PYTHON = Join-Path $runtime 'python\speech\Scripts\python.exe'
$env:TIPPY_OCR_PYTHON = Join-Path $runtime 'python\ocr\Scripts\python.exe'
$env:TIPPY_VISION_PYTHON = Join-Path $runtime 'python\vision\Scripts\python.exe'
$env:TIPPY_WHISPER_MODEL = 'Systran/faster-whisper-small.en'
$env:TIPPY_WHISPER_CPP_MODEL = Join-Path $runtime 'models\whisper\ggml-tiny.en.bin'
$env:HF_HOME = Join-Path $runtime 'models\huggingface'
$env:HUGGINGFACE_HUB_CACHE = Join-Path $env:HF_HOME 'hub'
$env:HF_HUB_CACHE = $env:HUGGINGFACE_HUB_CACHE
$env:HF_HUB_OFFLINE = '1'
$env:TRANSFORMERS_OFFLINE = '1'
$env:QWEN_MIN_FREE_VRAM_MB = '4096'
$env:TIPPY_SAFE_STARTUP = '1'
$env:TIPPY_CANONICAL_SESSION_AUTHORIZE = '1'
$env:TIPPY_CANONICAL_PREFLIGHT = '1'
$env:TIPPY_RESOURCE_PROFILE = 'streaming_safe'
$env:TIPPY_PARALLEL_LIMIT = '1'
$env:TIPPY_FFMPEG_THREADS = '1'
$env:TIPPY_DATA_DIR = $data
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $data 'webview'
Remove-Item Env:TIPPY_GUARD_SIMULATE -ErrorAction SilentlyContinue

$proc = Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe) -PassThru
$preflightPath = Join-Path $data 'canonical-preflight.json'
$deadline = (Get-Date).AddSeconds(45)
while ((Get-Date) -lt $deadline) {
  if (Test-Path -LiteralPath $preflightPath) { break }
  Start-Sleep -Milliseconds 400
}
Get-Process tippy-studio-preview -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep 1
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and $_.CommandLine -match 'webview-exe-name=tippy-studio-preview' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

if (-not (Test-Path -LiteralPath $preflightPath)) {
  throw "canonical-preflight.json was not written under $data"
}
$pf = Get-Content -LiteralPath $preflightPath -Raw | ConvertFrom-Json
Write-Host ($pf | ConvertTo-Json -Depth 6)

if (-not $pf.safeStartup) { throw 'PREFLIGHT FAIL: safeStartup must be true' }
if (-not $pf.sessionAuthorizeEnv) { throw 'PREFLIGHT FAIL: sessionAuthorizeEnv must be true' }
if (-not $pf.effectiveFlags.desktopVodIntelligence) {
  throw "PREFLIGHT FAIL: effective desktopVodIntelligence false; blocked=$($pf.canonicalIntelligence.blockedReason)"
}
if ($pf.selectedEngine -ne 'canonical') {
  throw "PREFLIGHT FAIL: selectedEngine=$($pf.selectedEngine) (want canonical)"
}
if (-not $pf.canonicalIntelligence.canRun) {
  throw "PREFLIGHT FAIL: canRun=false reasons=$($pf.canonicalIntelligence.reasons -join '; ')"
}
if (-not $pf.guard.sessionAuthorized) { throw 'PREFLIGHT FAIL: Guard sessionAuthorized=false' }
if ($pf.guard.intensiveBlocked) { throw 'PREFLIGHT FAIL: Guard intensiveBlocked=true' }
if ($pf.guard.crashRecovery -or $pf.guard.emergencyActive -or $pf.guard.restartLoopBlocked) {
  throw 'PREFLIGHT FAIL: Guard lock active'
}
if (-not $pf.dependencies.speechReady) { throw 'PREFLIGHT FAIL blocked:component=faster-whisper-python speech not ready' }
if (-not $pf.canonicalIntelligence.fasterWhisperModelReady) {
  throw "PREFLIGHT FAIL blocked:component=faster-whisper-model model=$($pf.canonicalIntelligence.fasterWhisperModel)"
}
if ($pf.canonicalIntelligence.fasterWhisperModel -match 'ggml|\.bin') {
  throw "PREFLIGHT FAIL blocked:component=faster-whisper-model ggml path leaked into TIPPY_WHISPER_MODEL=$($pf.canonicalIntelligence.fasterWhisperModel)"
}
if (-not $pf.canonicalIntelligence.rapidOcrReady) { throw 'PREFLIGHT FAIL blocked:component=rapidocr' }
if (-not $pf.canonicalIntelligence.siglipReady) { throw 'PREFLIGHT FAIL blocked:component=siglip' }
if (-not $pf.canonicalIntelligence.qwenModelReady) { throw 'PREFLIGHT FAIL blocked:component=qwen3-vl' }
if (-not $pf.dependencies.scannerCli) { throw 'PREFLIGHT FAIL blocked:component=scanner-cli' }
if (-not $pf.dependencies.directorWorker) { throw 'PREFLIGHT FAIL blocked:component=director-worker' }

$result = [ordered]@{
  status = 'PASS'
  commit = $commit
  fullSha = $full
  exeSha256 = $sha
  selectedEngine = $pf.selectedEngine
  preflightPath = $preflightPath
}
$outDir = 'C:\Users\Gaming\AppData\Local\Cursor\AgentStores\cursor_agent_stores\bc-a66b173d-b85b-4d96-bac0-47d1fc41d1b3\files\media\t3-canonical'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$result | ConvertTo-Json | Set-Content (Join-Path $outDir "t3-canonical-preflight-$commit.json") -Encoding utf8
Write-Host "PREFLIGHT PASS selectedEngine=canonical sessionAuthorized=true"
exit 0
