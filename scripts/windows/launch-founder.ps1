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
$exe = Join-Path $desktop 'src-tauri\target\debug\tippy-desktop.exe'
if (-not $CheckRecording -and -not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'Build the Windows debug executable first.' }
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
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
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
Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue
Start-Process -FilePath $exe -PassThru
