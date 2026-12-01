param([switch]$Install, [string]$MediaBin)
$ErrorActionPreference = 'Stop'
if ($Install) {
    $winget = (Get-Command winget.exe -ErrorAction Stop).Source
    & $winget install --id Rustlang.Rustup -e --accept-source-agreements --accept-package-agreements
    if ($LASTEXITCODE -notin @(0, -1978335189)) { throw "Rustup installer exit $LASTEXITCODE" }
    & $winget install --id Microsoft.VisualStudio.2022.BuildTools -e --accept-source-agreements --accept-package-agreements --override '--wait --passive --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended'
    if ($LASTEXITCODE -notin @(0, -1978335189)) { throw "Build Tools installer exit $LASTEXITCODE" }
}

$nodeHome = Join-Path $env:ProgramFiles 'nodejs'
$cargoHome = Join-Path $env:USERPROFILE '.cargo\bin'
$env:Path = "$nodeHome;$cargoHome;$env:Path"
if ($MediaBin) { $env:Path = "$( (Resolve-Path -LiteralPath $MediaBin).Path );$env:Path" }
$missing = @()
foreach ($name in 'node.exe','npm.cmd','cargo.exe','rustc.exe','ffmpeg.exe','ffprobe.exe') {
    $command = Get-Command $name -ErrorAction SilentlyContinue
    if ($command) { Write-Output "$name $($command.Source)" }
    else { $missing += $name }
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
