# Dry-run wrapper for 10–15 min acceptance fixture (stream-copy concat).
# Forbidden: FP10, 35GB recording. No encode unless authorized.
param([switch]$Execute)
$ErrorActionPreference = 'Stop'
$engine = $env:TIPPY_STREAMERSTIP_REACT_ROOT
if (-not $engine) { $engine = 'E:\streamerstipReact-webcam-fuse-a428' }
$script = Join-Path $engine 'services\tippy-vod-scanner\scripts\prepare-10-15min-acceptance-fixture.mjs'
if (-not (Test-Path $script)) {
  $script = Join-Path 'E:\streamerstipReact-unified-pin' 'services\tippy-vod-scanner\scripts\prepare-10-15min-acceptance-fixture.mjs'
}
if (-not (Test-Path $script)) { throw "Missing $script" }
$nodeArgs = @($script)
if ($Execute) {
  if ($env:TIPPY_LONGFORM_FIXTURE_BUILD -ne '1') {
    throw 'Refusing encode: set TIPPY_LONGFORM_FIXTURE_BUILD=1 after founder GO'
  }
  $nodeArgs += '--execute'
}
Write-Host "node $($nodeArgs -join ' ')"
& node @nodeArgs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
