# Lightweight PREFLIGHT before canonical T3. No recording import.
# Verifies exe/commit, effective flags (post SAFE_STARTUP + session auth),
# selected engine=canonical, deps, and Guard admission — then exits.
$ErrorActionPreference = 'Stop'
$desktop = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$expectedCommit = '892e0c4'
$expectedExeSha = $null # filled after rebuild; optional pin
$commit = (git -C $desktop rev-parse --short HEAD).Trim()
$full = (git -C $desktop rev-parse HEAD).Trim()
$exe = Join-Path $desktop 'src-tauri\target\preview\tippy-studio-preview.exe'
$runtime = Join-Path (Split-Path $exe) 'tippy-runtime'
if (-not (Test-Path -LiteralPath $exe)) { throw "Preview exe missing: $exe" }
$sha = (Get-FileHash $exe -Algorithm SHA256).Hash
Write-Host "preflight commit=$commit full=$full"
Write-Host "preflight exe sha256=$sha"
if ($expectedCommit -and $commit -ne $expectedCommit) {
  # After this change lands, head moves; allow current HEAD when retesting post-fix.
  Write-Host "note: HEAD $commit (pin was $expectedCommit for prior FAIL baseline)"
}
foreach ($req in @(
  (Join-Path $runtime 'bin\whisper-cli.exe'),
  (Join-Path $runtime 'python\speech\Scripts\python.exe'),
  (Join-Path $runtime 'python\ocr\Scripts\python.exe'),
  (Join-Path $runtime 'python\vision\Scripts\python.exe'),
  (Join-Path $runtime 'engine\services\tippy-vod-scanner\src\cli.ts'),
  (Join-Path $runtime 'engine\services\tippy-vod-scanner\src\desktopDirector.ts')
)) {
  if (-not (Test-Path -LiteralPath $req)) { throw "Missing dependency: $req" }
}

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
if (-not $pf.dependencies.speechReady) { throw 'PREFLIGHT FAIL: speech not ready' }
if (-not $pf.dependencies.scannerCli) { throw 'PREFLIGHT FAIL: scannerCli missing' }
if (-not $pf.dependencies.directorWorker) { throw 'PREFLIGHT FAIL: directorWorker missing' }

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
