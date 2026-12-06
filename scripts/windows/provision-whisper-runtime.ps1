# Stage whisper.cpp (whisper-cli + ggml-tiny.en.bin) into an existing tippy-runtime tree.
# No new package manager — same release URLs as setup-dev.ps1 -Install.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$RuntimeRoot,
    [switch]$NoHostCopy
)
$ErrorActionPreference = 'Stop'
$runtime = [IO.Path]::GetFullPath($RuntimeRoot)
$bin = Join-Path $runtime 'bin'
$modelDir = Join-Path $runtime 'models\whisper'
$whisperCli = Join-Path $bin 'whisper-cli.exe'
$whisperModel = Join-Path $modelDir 'ggml-tiny.en.bin'
New-Item -ItemType Directory -Force -Path $bin, $modelDir | Out-Null

function Copy-HostWhisper {
    $hostCli = Join-Path $env:USERPROFILE '.local\bin\whisper-cli.exe'
    if ((-not (Test-Path -LiteralPath $whisperCli -PathType Leaf)) -and (Test-Path -LiteralPath $hostCli -PathType Leaf)) {
        Copy-Item -LiteralPath $hostCli -Destination $whisperCli -Force
        Get-ChildItem -LiteralPath (Split-Path $hostCli) -Filter 'whisper*.dll' -ErrorAction SilentlyContinue |
            ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $bin $_.Name) -Force }
        Get-ChildItem -LiteralPath (Split-Path $hostCli) -Filter 'ggml*.dll' -ErrorAction SilentlyContinue |
            ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $bin $_.Name) -Force }
    }
    $hostModel = Join-Path $env:USERPROFILE '.local\share\tippy\ggml-tiny.en.bin'
    if ((-not (Test-Path -LiteralPath $whisperModel -PathType Leaf)) -and (Test-Path -LiteralPath $hostModel -PathType Leaf)) {
        Copy-Item -LiteralPath $hostModel -Destination $whisperModel -Force
    }
}

function Install-WhisperRelease {
    if (-not (Test-Path -LiteralPath $whisperCli -PathType Leaf)) {
        $zip = Join-Path $env:TEMP 'tippy-whisper-bin.zip'
        $extract = Join-Path $env:TEMP 'tippy-whisper-runtime-bin'
        Invoke-WebRequest -Uri 'https://github.com/ggml-org/whisper.cpp/releases/download/v1.8.2/whisper-bin-x64.zip' -OutFile $zip
        if (Test-Path -LiteralPath $extract) { Remove-Item -LiteralPath $extract -Recurse -Force }
        Expand-Archive -LiteralPath $zip -DestinationPath $extract -Force
        $found = Get-ChildItem -LiteralPath $extract -Recurse -Filter 'whisper-cli.exe' | Select-Object -First 1
        if (-not $found) { throw 'whisper-cli.exe missing from whisper.cpp Windows release.' }
        Copy-Item -LiteralPath $found.FullName -Destination $whisperCli -Force
        Get-ChildItem -LiteralPath $found.DirectoryName -Filter '*.dll' | ForEach-Object {
            Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $bin $_.Name) -Force
        }
    }
    if (-not (Test-Path -LiteralPath $whisperModel -PathType Leaf)) {
        Invoke-WebRequest -Uri 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en.bin' -OutFile $whisperModel
    }
}

if (-not $NoHostCopy) { Copy-HostWhisper }
if (-not ((Test-Path -LiteralPath $whisperCli -PathType Leaf) -and (Test-Path -LiteralPath $whisperModel -PathType Leaf))) {
    Install-WhisperRelease
}
if (-not (Test-Path -LiteralPath $whisperCli -PathType Leaf)) { throw "Failed to stage whisper-cli into $bin" }
if (-not (Test-Path -LiteralPath $whisperModel -PathType Leaf)) { throw "Failed to stage ggml-tiny.en.bin into $modelDir" }
Write-Host "Whisper runtime ready: $whisperCli"
Write-Host "Whisper model ready: $whisperModel"
