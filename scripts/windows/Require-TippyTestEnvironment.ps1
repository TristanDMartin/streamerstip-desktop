# Fail-closed environment gate for Tippy destructive / resource tests.
# Dot-source, then call Assert-TippyDestructiveTestAllowed.
# Unit-testable predicates: Test-Tippy* (return bool). Assert-* exits 2 on refuse.
#
# Destructive runs require ALL of:
#   1) Not Gaming-PC identity
#   2) Verified virtualization (hypervisor present)
#   3) Short-lived host-written auth token file (not inventable by the test via env alone)
#   4) Sandbox-path check on TIPPY_DATA_DIR / TIPPY_ISOLATED_SANDBOX
# Missing any => refuse.

Set-StrictMode -Version Latest

function Test-TippyIsGamingIdentity {
  $cn = [string]$env:COMPUTERNAME
  if ($cn -match 'gaming|founder-pc') { return $true }
  if ([string]$env:USERNAME -match '^(Gaming)$') { return $true }
  if ([string]$env:TIPPY_HOST_ROLE -match '^(gaming_pc|gaming)$') { return $true }
  return $false
}

function Test-TippyHypervisorPresent {
  # Prefer explicit host attestation file written outside the guest (Hyper-V host).
  $attest = [string]$env:TIPPY_HYPERVISOR_ATTESTATION
  if ($attest -and (Test-Path -LiteralPath $attest)) {
    try {
      $txt = (Get-Content -LiteralPath $attest -Raw -ErrorAction Stop).Trim()
      if ($txt -match '(?i)^hypervisor=(present|hyper-v|isolated_vm)\b') { return $true }
    } catch {}
  }
  try {
    $cs = Get-CimInstance Win32_ComputerSystem -ErrorAction Stop
    if ($cs.HypervisorPresent -eq $true) { return $true }
  } catch {}
  # Nested virtualization / some guests expose this registry value.
  try {
    $v = Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Virtual Machine\Guest\Parameters' -ErrorAction Stop
    if ($v.VirtualMachineName -or $v.HostName) { return $true }
  } catch {}
  return $false
}

function Test-TippyIsolatedAuthTokenValid {
  param([datetime]$Now = $(Get-Date).ToUniversalTime())
  $path = [string]$env:TIPPY_ISOLATED_AUTH_PATH
  if (-not $path) { return $false }
  if (-not (Test-Path -LiteralPath $path)) { return $false }
  # Token must live under the sandbox root (host-placed), not an arbitrary writable path.
  $sandbox = [string]$env:TIPPY_ISOLATED_SANDBOX
  if (-not $sandbox) { return $false }
  $fullToken = [IO.Path]::GetFullPath($path)
  $fullSandbox = [IO.Path]::GetFullPath($sandbox).TrimEnd('\') + '\'
  if (-not $fullToken.StartsWith($fullSandbox, [StringComparison]::OrdinalIgnoreCase)) { return $false }
  try {
    $raw = (Get-Content -LiteralPath $path -Raw -ErrorAction Stop).Trim()
  } catch { return $false }
  # Format: tippy-isolated-auth|v1|<unixExpires>|<nonce>
  # Host writes this file; tests must not mint it (unit tests pass a fixture path).
  if ($raw -notmatch '^tippy-isolated-auth\|v1\|(\d+)\|([A-Za-z0-9_-]{8,})$') { return $false }
  $expires = [int64]$Matches[1]
  $nowUnix = [int64][DateTimeOffset]::new($Now).ToUnixTimeSeconds()
  if ($nowUnix -gt $expires) { return $false }
  # Reject absurdly long-lived tokens (>2h) even if clock skew.
  if (($expires - $nowUnix) -gt 7200) { return $false }
  return $true
}

function Test-TippySandboxPathOk {
  $sandbox = [string]$env:TIPPY_ISOLATED_SANDBOX
  if (-not $sandbox) { return $false }
  if ($sandbox -notmatch '(?i)tippy-test-sandbox|TippyTestIsolated') { return $false }
  if ($sandbox -match 'Tippy Studio Founder|Tippy Studio Preview') { return $false }
  $data = [string]$env:TIPPY_DATA_DIR
  if (-not $data) { return $false }
  try {
    $fullData = [IO.Path]::GetFullPath($data)
    $fullSandbox = [IO.Path]::GetFullPath($sandbox).TrimEnd('\') + '\'
    if (-not $fullData.StartsWith($fullSandbox, [StringComparison]::OrdinalIgnoreCase)) { return $false }
  } catch { return $false }
  if ($data -match 'Tippy Studio Founder|Tippy Studio Preview') { return $false }
  return $true
}

function Get-TippyDestructiveGateDenialReason {
  param([datetime]$Now = $(Get-Date).ToUniversalTime())
  if ([string]$env:TIPPY_ALLOW_DESTRUCTIVE_ON_GAMING -match '^(1|true)$') {
    return 'bypass_env_ignored'
  }
  if (Test-TippyIsGamingIdentity) { return 'gaming_identity' }
  if (-not (Test-TippyHypervisorPresent)) { return 'hypervisor_not_verified' }
  if (-not (Test-TippySandboxPathOk)) { return 'sandbox_path_invalid' }
  if (-not (Test-TippyIsolatedAuthTokenValid -Now $Now)) { return 'auth_token_invalid' }
  $envName = ([string]$env:TIPPY_TEST_ENV).Trim().ToLowerInvariant()
  if ($envName -ne 'isolated_vm') { return 'tippy_test_env_not_isolated_vm' }
  return $null
}

function Assert-TippyDestructiveTestAllowed {
  param([string]$ScriptName = $MyInvocation.ScriptName)
  $reason = Get-TippyDestructiveGateDenialReason
  if ($reason) {
    Write-Error "REFUSED: destructive Tippy test blocked ($reason). Need non-Gaming host + verified hypervisor + host-written auth token + sandbox path. script=$ScriptName"
    exit 2
  }
  Write-Host "OK: destructive gate passed script=$ScriptName"
}

function Assert-TippyFounderAcceptanceAllowed {
  if (([string]$env:TIPPY_TEST_ENV).Trim().ToLowerInvariant() -eq 'isolated_vm') {
    Write-Error 'REFUSED: founder-acceptance script under TIPPY_TEST_ENV=isolated_vm'
    exit 2
  }
  if ([string]$env:TIPPY_DESTRUCTIVE -match '^(1|true)$') {
    Write-Error 'REFUSED: TIPPY_DESTRUCTIVE not allowed on founder acceptance hosts'
    exit 2
  }
}
