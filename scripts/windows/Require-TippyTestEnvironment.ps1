# Fail-closed environment gate for Tippy destructive / resource tests.
# Dot-source or call Assert-TippyDestructiveTestAllowed before any allocator,
# Job Object stress, crash injection, or intentional exhaustion work.
#
# Environments:
#   founder_acceptance — Gaming PC normal use / authorized UI processing only
#   isolated_vm        — memory ceilings, crash recovery, worker kill, simulated exhaustion
#   ci                 — unit/integration/security (non-destructive by default)
#
# Destructive scripts MUST call Assert-TippyDestructiveTestAllowed and will exit 2
# unless TIPPY_TEST_ENV=isolated_vm AND no Gaming-PC markers are present.

Set-StrictMode -Version Latest

function Get-TippyHostRole {
  $explicit = [string]$env:TIPPY_HOST_ROLE
  if ($explicit) { return $explicit.Trim().ToLowerInvariant() }
  $cn = [string]$env:COMPUTERNAME
  # Founder Gaming PC hostname is GAMING (case-insensitive).
  if ($cn -match 'gaming|founder-pc') { return 'gaming_pc' }
  if ($env:USERNAME -match '^(Gaming)$') { return 'gaming_pc' }
  if ($env:TIPPY_TEST_ENV -eq 'ci' -or $env:CI -eq 'true' -or $env:GITHUB_ACTIONS -eq 'true') { return 'ci' }
  if ($env:TIPPY_TEST_ENV -eq 'isolated_vm') { return 'isolated_vm' }
  return 'unknown'
}

function Test-TippyFounderWorkspaceMarker {
  $markers = @(
    $env:TIPPY_DATA_DIR,
    $env:WEBVIEW2_USER_DATA_FOLDER,
    $env:LOCALAPPDATA + '\Tippy Studio Founder',
    $env:LOCALAPPDATA + '\Tippy Studio Founder Fidelity'
  ) | Where-Object { $_ }
  foreach ($m in $markers) {
    if ($m -match 'Tippy Studio Founder') { return $true }
  }
  # Active Preview data dirs used for founder-facing work on this machine
  if ($env:TIPPY_DATA_DIR -and ($env:TIPPY_DATA_DIR -notmatch 'TippyTestIsolated|tippy-test-sandbox|isolated_vm')) {
    if ($env:TIPPY_DATA_DIR -match 'Tippy Studio (Preview|Founder)') { return $true }
  }
  return $false
}

function Get-TippyTestEnvironment {
  $raw = [string]$env:TIPPY_TEST_ENV
  if (-not $raw) { return $null }
  return $raw.Trim().ToLowerInvariant()
}

<#
.SYNOPSIS
  Refuse destructive Tippy tests on the founder's Gaming PC (fail-closed).
#>
function Assert-TippyDestructiveTestAllowed {
  param(
    [string]$ScriptName = $MyInvocation.ScriptName
  )
  $envName = Get-TippyTestEnvironment
  $role = Get-TippyHostRole
  $founderWs = Test-TippyFounderWorkspaceMarker
  $bypassAttempt = [string]$env:TIPPY_ALLOW_DESTRUCTIVE_ON_GAMING

  if ($bypassAttempt -eq '1' -or $bypassAttempt -eq 'true') {
    Write-Error "REFUSED: TIPPY_ALLOW_DESTRUCTIVE_ON_GAMING is ignored (fail-closed). Destructive tests require an isolated_vm host."
    exit 2
  }
  if ($role -eq 'gaming_pc') {
    Write-Error "REFUSED: host role=gaming_pc (computer=$($env:COMPUTERNAME)). Destructive Tippy tests must not run on the founder's Gaming PC."
    exit 2
  }
  if ($founderWs) {
    Write-Error "REFUSED: founder/preview workspace markers present in TIPPY_DATA_DIR or paths. Use TIPPY_DATA_DIR under an isolated sandbox only."
    exit 2
  }
  if ($envName -ne 'isolated_vm') {
    Write-Error "REFUSED: TIPPY_TEST_ENV='$envName' (need exactly 'isolated_vm' for destructive/resource tests). Founder acceptance and CI must not run allocator/JO exhaustion scripts."
    exit 2
  }
  if (-not $env:TIPPY_ISOLATED_CONFIRM -or $env:TIPPY_ISOLATED_CONFIRM -ne 'I_ACCEPT_ISOLATED_RESOURCE_TESTS') {
    Write-Error "REFUSED: set TIPPY_ISOLATED_CONFIRM=I_ACCEPT_ISOLATED_RESOURCE_TESTS on the isolated VM (explicit confirm; hard to bypass accidentally)."
    exit 2
  }
  Write-Host "OK: destructive test gate passed env=isolated_vm role=$role script=$ScriptName"
}

<#
.SYNOPSIS
  Soft gate for founder-acceptance scripts (UI / authorized processing). Still refuses JO/alloc markers.
#>
function Assert-TippyFounderAcceptanceAllowed {
  $envName = Get-TippyTestEnvironment
  if ($envName -eq 'isolated_vm') {
    Write-Error "REFUSED: founder-acceptance script under TIPPY_TEST_ENV=isolated_vm — use the dedicated acceptance launcher."
    exit 2
  }
  if ($env:TIPPY_DESTRUCTIVE -eq '1') {
    Write-Error "REFUSED: TIPPY_DESTRUCTIVE=1 is not allowed on founder acceptance hosts."
    exit 2
  }
}
