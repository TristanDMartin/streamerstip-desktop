# Isolated clean-install check: tippy-runtime Whisper only (no ~/.local, no prior PATH tools).
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$desktop = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$stamp = Get-Date -Format 'HHmmss'
$root = Join-Path $env:TEMP "tippy-whisper-clean-$stamp"
$isolatedHome = Join-Path $root 'home'
$runtime = Join-Path $root 'tippy-runtime'
New-Item -ItemType Directory -Force -Path $isolatedHome, $runtime | Out-Null

# Fresh download into the isolated runtime — no ~/.local host copy.
& (Join-Path $PSScriptRoot 'provision-whisper-runtime.ps1') -RuntimeRoot $runtime -NoHostCopy
if ($LASTEXITCODE) { throw "provision failed: $LASTEXITCODE" }

$cli = Join-Path $runtime 'bin\whisper-cli.exe'
$model = Join-Path $runtime 'models\whisper\ggml-tiny.en.bin'
if (-not (Test-Path -LiteralPath $cli -PathType Leaf)) { throw "missing $cli" }
if (-not (Test-Path -LiteralPath $model -PathType Leaf)) { throw "missing $model" }

$prevHome = [Environment]::GetEnvironmentVariable('HOME')
$prevProfile = $env:USERPROFILE
$prevPath = $env:Path
$prevModel = $env:TIPPY_WHISPER_MODEL
$prevRuntime = $env:TIPPY_PACKAGED_RUNTIME
# Unit test uses discover_with (no PATH), so run it with the normal toolchain PATH.
Push-Location (Join-Path $desktop 'src-tauri')
cargo +1.91.0 test --features custom-protocol --lib packaged_runtime_whisper_without_home_local
if ($LASTEXITCODE) { throw "cargo whisper clean-install test failed: $LASTEXITCODE" }
Pop-Location
try {
    [Environment]::SetEnvironmentVariable('HOME', $isolatedHome)
    $env:USERPROFILE = $isolatedHome
    Remove-Item Env:TIPPY_WHISPER_MODEL -ErrorAction SilentlyContinue
    # Strip user .local and cargo/dev bins; keep only the isolated runtime bin + system32.
    $system32 = Join-Path $env:WINDIR 'System32'
    $env:Path = "$(Join-Path $runtime 'bin');$system32"
    $env:TIPPY_PACKAGED_RUNTIME = $runtime

    if (Test-Path -LiteralPath (Join-Path $isolatedHome '.local')) {
        throw 'clean profile unexpectedly contains .local'
    }
    $resolved = Get-Command whisper-cli.exe -ErrorAction Stop
    if ($resolved.Source -ne $cli) {
        throw "whisper-cli resolved to $($resolved.Source), expected $cli"
    }
    & $cli -h | Out-Null
    if ($LASTEXITCODE -notin @(0, 1)) { throw "whisper-cli -h failed: $LASTEXITCODE" }
    if (-not (Test-Path -LiteralPath $model -PathType Leaf)) { throw 'model missing after PATH isolation' }
    Write-Host "Isolated whisper-cli: $($resolved.Source)"
    Write-Host "Isolated model: $model"
}
finally {
    if ($null -ne $prevHome) { [Environment]::SetEnvironmentVariable('HOME', $prevHome) }
    else { [Environment]::SetEnvironmentVariable('HOME', $null) }
    if ($null -ne $prevProfile) { $env:USERPROFILE = $prevProfile }
    $env:Path = $prevPath
    if ($null -ne $prevModel) { $env:TIPPY_WHISPER_MODEL = $prevModel } else { Remove-Item Env:TIPPY_WHISPER_MODEL -ErrorAction SilentlyContinue }
    if ($null -ne $prevRuntime) { $env:TIPPY_PACKAGED_RUNTIME = $prevRuntime } else { Remove-Item Env:TIPPY_PACKAGED_RUNTIME -ErrorAction SilentlyContinue }
}

Write-Host "PASS clean-install Whisper via tippy-runtime only ($runtime)"
Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
