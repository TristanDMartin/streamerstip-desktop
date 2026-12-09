[CmdletBinding()]
param(
    [string]$ScannerRoot,
    [string]$DataDir = (Join-Path $env:LOCALAPPDATA 'Tippy Studio Founder'),
    [string]$MediaBin,
    [string]$SpeechPython,
    [string]$CheckRecording
)
$ErrorActionPreference = 'Stop'
$desktop = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$founderExe = Join-Path $desktop 'src-tauri\target\founder\tippy-studio-founder.exe'
$devExe = Join-Path $desktop 'src-tauri\target\debug\tippy-desktop.exe'
$distIndex = Join-Path $desktop 'dist\index.html'
if (-not $CheckRecording) {
    if (-not (Test-Path -LiteralPath $distIndex -PathType Leaf)) {
        throw 'Founder launch requires bundled frontend assets. Run scripts\windows\build-founder.ps1 first.'
    }
    if (-not (Test-Path -LiteralPath $founderExe -PathType Leaf)) {
        if (-not (Test-Path -LiteralPath $devExe -PathType Leaf)) {
            throw 'Build the founder executable first (scripts\windows\build-founder.ps1).'
        }
        New-Item -ItemType Directory -Force -Path (Split-Path $founderExe) | Out-Null
        Copy-Item -LiteralPath $devExe -Destination $founderExe -Force
    }
}
if (-not $ScannerRoot) {
    $ScannerRoot = Join-Path (Split-Path $desktop -Parent) 'tippy-vod-codex-integration'
}
$ScannerRoot = (Resolve-Path -LiteralPath $ScannerRoot).Path
foreach ($worker in 'cli.ts','desktopAssembly.ts') {
    if (-not (Test-Path -LiteralPath (Join-Path $ScannerRoot "services\tippy-vod-scanner\src\$worker") -PathType Leaf)) {
        throw "The configured scanner checkout is missing $worker."
    }
}
if (-not $MediaBin -and -not (Get-Command ffmpeg.exe -ErrorAction SilentlyContinue)) {
    $MediaBin = Get-ChildItem -Path "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Gyan.FFmpeg_*\ffmpeg-*\bin" -Directory -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if ($MediaBin) { $env:Path = "$MediaBin;$env:Path" }
$localBin = Join-Path $env:USERPROFILE '.local\bin'
if (Test-Path -LiteralPath $localBin) { $env:Path = "$localBin;$env:Path" }
if (-not $env:TIPPY_WHISPER_MODEL) {
    $model = Join-Path $env:USERPROFILE '.local\share\tippy\ggml-tiny.en.bin'
    if (Test-Path -LiteralPath $model -PathType Leaf) { $env:TIPPY_WHISPER_MODEL = $model }
}
if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) {
    $env:Path = "$env:ProgramFiles\nodejs;$env:Path"
}
foreach ($command in 'node.exe','ffmpeg.exe','ffprobe.exe') {
    if (-not (Get-Command $command -ErrorAction SilentlyContinue)) { throw "$command is required on PATH." }
}
$encoders = & ffmpeg.exe -hide_banner -encoders
if ($LASTEXITCODE -ne 0 -or ($encoders -join "\n") -notmatch '\bh264_mf\b') { throw 'FFmpeg must provide the Windows h264_mf playback encoder.' }
& node.exe --experimental-strip-types --eval 'process.exit(0)'
if ($LASTEXITCODE -ne 0) { throw 'Node must support TypeScript stripping for the local scanner.' }
$DataDir = [IO.Path]::GetFullPath($DataDir)
$env:TIPPY_DATA_DIR = $DataDir
$env:TIPPY_STREAMERSTIP_REACT_ROOT = $ScannerRoot
$env:TIPPY_PROFILE = 'founder'
$env:TIPPY_ALLOW_AUTOMATION_RESTART = '0'
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $DataDir 'webview'
if (-not $SpeechPython -and -not $env:TIPPY_FASTER_WHISPER_PYTHON) {
    $candidate = Join-Path (Split-Path $desktop -Parent) 'tippy-vod-tools\.venv\Scripts\python.exe'
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { $SpeechPython = $candidate }
}
if ($SpeechPython) {
    $env:TIPPY_FASTER_WHISPER_PYTHON = (Resolve-Path -LiteralPath $SpeechPython).Path
}
$localTools = Join-Path (Split-Path $desktop -Parent) 'tippy-vod-tools'
foreach ($provider in @{ TIPPY_OCR_PYTHON = 'ocr-cpu'; TIPPY_VISION_PYTHON = 'vision' }.GetEnumerator()) {
    $candidate = Join-Path $localTools "$($provider.Value)\Scripts\python.exe"
    if (-not [Environment]::GetEnvironmentVariable($provider.Key) -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
        [Environment]::SetEnvironmentVariable($provider.Key, $candidate, 'Process')
    }
}
$env:HF_HUB_OFFLINE = '1'
$env:TRANSFORMERS_OFFLINE = '1'
if ($CheckRecording) {
    $recording = Get-Item -LiteralPath $CheckRecording
    if ($recording.PSIsContainer) { throw 'Choose one authorized recording file for the health check.' }
    $scanner = Join-Path $ScannerRoot 'services/tippy-vod-scanner/src/cli.ts'
    & node.exe --experimental-strip-types $scanner preflight --root $recording.DirectoryName --file $recording.FullName --out $DataDir --desktop-local
    exit $LASTEXITCODE
}
New-Item -ItemType Directory -Force -Path $DataDir,(Join-Path $DataDir 'logs') | Out-Null
$flags = Join-Path $DataDir 'flags.json'
if (-not (Test-Path -LiteralPath $flags)) {
    $initial = @{
        desktopMultiAgent = $false
        desktopCloudRender = $false
        desktopAutoReframe = $false
        desktopCreatorMemory = $false
        desktopMobileApproval = $false
        desktopOperatorMode = $false
        desktopChatReplay = $false
        desktopVodIntelligence = $true
    }
    [IO.File]::WriteAllText($flags, ($initial | ConvertTo-Json))
}
# Founder must never expose CDP automation ports and must not depend on Vite.
Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue
Remove-Item Env:TIPPY_DEV_SERVER -ErrorAction SilentlyContinue
Write-Host "Launching Tippy FOUNDER build (bundled assets, isolated profile)"
Write-Host "  exe=$founderExe"
Write-Host "  TIPPY_DATA_DIR=$DataDir"
Write-Host "  Vite/CDP automation: disabled"
$proc = Start-Process -FilePath $founderExe -PassThru
$lock = @{
    at = [DateTime]::UtcNow.ToString('o')
    pid = $proc.Id
    exe = $founderExe
    dataDir = $DataDir
    profile = 'founder'
    automation = $false
}
[IO.File]::WriteAllText((Join-Path $DataDir 'founder.lock.json'), ($lock | ConvertTo-Json))
Write-Host "Founder PID $($proc.Id) — automation must not kill tippy-studio-founder.exe"
$proc
