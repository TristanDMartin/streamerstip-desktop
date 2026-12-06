param([switch]$Install, [string]$MediaBin)
$ErrorActionPreference = 'Stop'
$localBin = Join-Path $env:USERPROFILE '.local\bin'
$localModelDir = Join-Path $env:USERPROFILE '.local\share\tippy'
$whisperCli = Join-Path $localBin 'whisper-cli.exe'
$whisperModel = Join-Path $localModelDir 'ggml-tiny.en.bin'
if ($Install) {
    $winget = (Get-Command winget.exe -ErrorAction Stop).Source
    & $winget install --id Rustlang.Rustup -e --accept-source-agreements --accept-package-agreements
    if ($LASTEXITCODE -notin @(0, -1978335189)) { throw "Rustup installer exit $LASTEXITCODE" }
    & $winget install --id Microsoft.VisualStudio.2022.BuildTools -e --accept-source-agreements --accept-package-agreements --override '--wait --passive --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended'
    if ($LASTEXITCODE -notin @(0, -1978335189)) { throw "Build Tools installer exit $LASTEXITCODE" }
    # Stage whisper.cpp into the existing ~/.local layout (no new package manager).
    New-Item -ItemType Directory -Force -Path $localBin, $localModelDir | Out-Null
    if (-not (Test-Path -LiteralPath $whisperCli -PathType Leaf)) {
        $zip = Join-Path $env:TEMP 'tippy-whisper-bin.zip'
        $extract = Join-Path $env:TEMP 'tippy-whisper-bin'
        Invoke-WebRequest -Uri 'https://github.com/ggerganov/whisper.cpp/releases/download/v1.7.5/whisper-bin-x64.zip' -OutFile $zip
        if (Test-Path -LiteralPath $extract) { Remove-Item -LiteralPath $extract -Recurse -Force }
        Expand-Archive -LiteralPath $zip -DestinationPath $extract -Force
        $found = Get-ChildItem -LiteralPath $extract -Recurse -Filter 'whisper-cli.exe' | Select-Object -First 1
        if (-not $found) { throw 'whisper-cli.exe missing from whisper.cpp Windows release.' }
        Copy-Item -LiteralPath $found.FullName -Destination $whisperCli -Force
        Get-ChildItem -LiteralPath $found.DirectoryName -Filter '*.dll' | ForEach-Object {
            Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $localBin $_.Name) -Force
        }
    }
    if (-not (Test-Path -LiteralPath $whisperModel -PathType Leaf)) {
        Invoke-WebRequest -Uri 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en.bin' -OutFile $whisperModel
    }
}

$nodeHome = Join-Path $env:ProgramFiles 'nodejs'
$cargoHome = Join-Path $env:USERPROFILE '.cargo\bin'
$env:Path = "$localBin;$nodeHome;$cargoHome;$env:Path"
if ($MediaBin) { $env:Path = "$( (Resolve-Path -LiteralPath $MediaBin).Path );$env:Path" }
if (Test-Path -LiteralPath $whisperModel -PathType Leaf) {
    $env:TIPPY_WHISPER_MODEL = $whisperModel
}
$missing = @()
foreach ($name in 'node.exe','npm.cmd','cargo.exe','rustc.exe','ffmpeg.exe','ffprobe.exe','whisper-cli.exe') {
    $command = Get-Command $name -ErrorAction SilentlyContinue
    if ($command) { Write-Output "$name $($command.Source)" }
    else { $missing += $name }
}
if (Test-Path -LiteralPath $whisperModel -PathType Leaf) {
    Write-Output "TIPPY_WHISPER_MODEL $whisperModel"
} else {
    $missing += 'ggml-tiny.en.bin (set TIPPY_WHISPER_MODEL or run setup-dev.ps1 -Install)'
}
$vswhere = Join-Path ( [Environment]::GetFolderPath('ProgramFilesX86') ) 'Microsoft Visual Studio\Installer\vswhere.exe'
if (Test-Path -LiteralPath $vswhere) {
    $msvc = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    if ($msvc) { Write-Output "MSVC $msvc" } else { $missing += 'MSVC x64 tools' }
} else { $missing += 'Visual Studio Build Tools' }
$sdk = Join-Path ( [Environment]::GetFolderPath('ProgramFilesX86') ) 'Windows Kits\10\Include'
if (!(Get-ChildItem -LiteralPath $sdk -Directory -ErrorAction SilentlyContinue | Where-Object {
    Test-Path -LiteralPath (Join-Path $_.FullName 'um\Windows.h')
} | Select-Object -First 1)) { $missing += 'Windows SDK' }
else { Write-Output "Windows SDK $sdk" }
$webview = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft\EdgeWebView\Application'
if (!(Get-ChildItem -LiteralPath $webview -Directory -ErrorAction SilentlyContinue | Where-Object {
    Test-Path -LiteralPath (Join-Path $_.FullName 'msedgewebview2.exe')
} | Select-Object -First 1)) { $missing += 'machine WebView2 runtime (check user installation if present)' }
else { Write-Output "WebView2 $webview" }
if ($missing.Count) { throw ('Missing or not on PATH: ' + ($missing -join ', ')) }
& rustc.exe --version
& cargo.exe --version
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
