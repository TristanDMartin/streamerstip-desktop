# Dry-run wrapper for engine stream-copy concat plans (10/30/60 min).
# Does not encode unless TIPPY_LONGFORM_FIXTURE_BUILD=1 and -Execute.
# Forbidden: FP10, 35GB recording.
param(
  [switch]$Execute
)
$ErrorActionPreference = 'Stop'
$engine = $env:TIPPY_STREAMERSTIP_REACT_ROOT
if (-not $engine) { $engine = 'E:\streamerstipReact-unified-pin' }
$script = Join-Path $engine 'services\tippy-vod-scanner\scripts\prepare-longform-progressive-fixtures.mjs'
if (-not (Test-Path $script)) { throw "Missing $script" }
$args = @('--experimental-strip-types', $script)
if ($Execute) {
  if ($env:TIPPY_LONGFORM_FIXTURE_BUILD -ne '1') {
    throw 'Refusing encode: set TIPPY_LONGFORM_FIXTURE_BUILD=1 after live session / founder GO'
  }
  $args += '--execute'
}
Write-Host "node $($args -join ' ')"
& node @args
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
