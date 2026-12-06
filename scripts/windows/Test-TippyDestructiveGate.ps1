# CI-safe unit tests for Require-TippyTestEnvironment.ps1 refusal logic.
# No Tippy app, no allocators, no Job Object stress.
$ErrorActionPreference = 'Stop'
$gate = Join-Path $PSScriptRoot 'Require-TippyTestEnvironment.ps1'
. $gate

$failed = 0
function Expect([string]$name, [bool]$actual, [bool]$want) {
  if ($actual -ne $want) {
    Write-Host "FAIL $name actual=$actual want=$want"
    $script:failed++
  } else {
    Write-Host "PASS $name"
  }
}
function ExpectReason([string]$name, [string]$actual, [string]$want) {
  if ($actual -ne $want) {
    Write-Host "FAIL $name actual=$actual want=$want"
    $script:failed++
  } else {
    Write-Host "PASS $name"
  }
}

# Save & clear process env we touch
$keys = @(
  'COMPUTERNAME','USERNAME','TIPPY_HOST_ROLE','TIPPY_TEST_ENV','TIPPY_ALLOW_DESTRUCTIVE_ON_GAMING',
  'TIPPY_ISOLATED_SANDBOX','TIPPY_DATA_DIR','TIPPY_ISOLATED_AUTH_PATH','TIPPY_HYPERVISOR_ATTESTATION','TIPPY_DESTRUCTIVE'
)
$saved = @{}
foreach ($k in $keys) { $saved[$k] = [Environment]::GetEnvironmentVariable($k, 'Process') }

try {
  # --- Gaming identity refuses ---
  $env:COMPUTERNAME = 'GAMING'
  $env:USERNAME = 'Other'
  $env:TIPPY_HOST_ROLE = ''
  Expect 'gaming_computername' (Test-TippyIsGamingIdentity) $true

  $env:COMPUTERNAME = 'LABBOX'
  $env:USERNAME = 'Gaming'
  Expect 'gaming_username' (Test-TippyIsGamingIdentity) $true

  $env:USERNAME = 'dev'
  $env:TIPPY_HOST_ROLE = 'gaming_pc'
  Expect 'gaming_role_env' (Test-TippyIsGamingIdentity) $true

  $env:TIPPY_HOST_ROLE = ''
  $env:COMPUTERNAME = 'LABBOX'
  Expect 'non_gaming' (Test-TippyIsGamingIdentity) $false

  # --- Sandbox path ---
  $tmp = Join-Path $env:TEMP ("tippy-gate-ut-" + [guid]::NewGuid().ToString('N'))
  $sandbox = Join-Path $tmp 'tippy-test-sandbox'
  $data = Join-Path $sandbox 'run1'
  New-Item -ItemType Directory -Force -Path $data | Out-Null
  $env:TIPPY_ISOLATED_SANDBOX = $sandbox
  $env:TIPPY_DATA_DIR = $data
  Expect 'sandbox_ok' (Test-TippySandboxPathOk) $true

  $env:TIPPY_DATA_DIR = Join-Path $env:LOCALAPPDATA 'Tippy Studio Preview Idle'
  Expect 'sandbox_rejects_preview' (Test-TippySandboxPathOk) $false

  $env:TIPPY_DATA_DIR = $data
  $env:TIPPY_ISOLATED_SANDBOX = Join-Path $env:LOCALAPPDATA 'Tippy Studio Founder'
  Expect 'sandbox_rejects_founder_root' (Test-TippySandboxPathOk) $false

  # --- Auth token ---
  $env:TIPPY_ISOLATED_SANDBOX = $sandbox
  $env:TIPPY_DATA_DIR = $data
  $auth = Join-Path $sandbox 'host-auth.token'
  $env:TIPPY_ISOLATED_AUTH_PATH = $auth
  $future = [int64][DateTimeOffset]::UtcNow.ToUnixTimeSeconds() + 600
  Set-Content -LiteralPath $auth -Value "tippy-isolated-auth|v1|$future|nonceABC12" -Encoding ascii
  Expect 'auth_valid' (Test-TippyIsolatedAuthTokenValid) $true

  $past = [int64][DateTimeOffset]::UtcNow.ToUnixTimeSeconds() - 10
  Set-Content -LiteralPath $auth -Value "tippy-isolated-auth|v1|$past|nonceABC12" -Encoding ascii
  Expect 'auth_expired' (Test-TippyIsolatedAuthTokenValid) $false

  Set-Content -LiteralPath $auth -Value 'not-a-token' -Encoding ascii
  Expect 'auth_malformed' (Test-TippyIsolatedAuthTokenValid) $false

  $env:TIPPY_ISOLATED_AUTH_PATH = Join-Path $env:TEMP 'evil-token.txt'
  Set-Content -LiteralPath $env:TIPPY_ISOLATED_AUTH_PATH -Value "tippy-isolated-auth|v1|$future|nonceABC12" -Encoding ascii
  Expect 'auth_outside_sandbox' (Test-TippyIsolatedAuthTokenValid) $false

  # --- Composite denial reasons (force hypervisor false via missing attest + clear gaming) ---
  $env:COMPUTERNAME = 'LABBOX'
  $env:USERNAME = 'dev'
  $env:TIPPY_HOST_ROLE = 'isolated_vm'
  $env:TIPPY_TEST_ENV = 'isolated_vm'
  $env:TIPPY_ALLOW_DESTRUCTIVE_ON_GAMING = ''
  $env:TIPPY_ISOLATED_SANDBOX = $sandbox
  $env:TIPPY_DATA_DIR = $data
  $env:TIPPY_ISOLATED_AUTH_PATH = $auth
  Set-Content -LiteralPath $auth -Value "tippy-isolated-auth|v1|$future|nonceABC12" -Encoding ascii
  Remove-Item Env:TIPPY_HYPERVISOR_ATTESTATION -ErrorAction SilentlyContinue
  # On Gaming physical host HypervisorPresent may be false — denial should be hypervisor or gaming.
  # Force non-gaming identity; if this machine reports hypervisor, inject failing attestation by pointing to bad file.
  $attest = Join-Path $sandbox 'hv.attest'
  $env:TIPPY_HYPERVISOR_ATTESTATION = $attest
  Set-Content -LiteralPath $attest -Value 'hypervisor=absent' -Encoding ascii
  # Attestation file exists but wrong content => Test-TippyHypervisorPresent may still true if WMI HypervisorPresent.
  # Denial reason helper: if hypervisor true on nested CI, still need all checks.
  $reason = Get-TippyDestructiveGateDenialReason
  if (Test-TippyHypervisorPresent) {
    # If hypervisor detected despite bad attest (WMI true), expect null or other — force gaming deny path instead
    $env:COMPUTERNAME = 'GAMING'
    ExpectReason 'deny_gaming' (Get-TippyDestructiveGateDenialReason) 'gaming_identity'
  } else {
    ExpectReason 'deny_no_hypervisor' $reason 'hypervisor_not_verified'
  }

  $env:COMPUTERNAME = 'LABBOX'
  $env:TIPPY_ALLOW_DESTRUCTIVE_ON_GAMING = '1'
  ExpectReason 'deny_bypass_ignored' (Get-TippyDestructiveGateDenialReason) 'bypass_env_ignored'

  # Happy path: attest present + auth + sandbox + non-gaming + isolated_vm
  $env:TIPPY_ALLOW_DESTRUCTIVE_ON_GAMING = ''
  $env:COMPUTERNAME = 'LABBOX'
  $env:TIPPY_HOST_ROLE = ''
  $env:TIPPY_TEST_ENV = 'isolated_vm'
  Set-Content -LiteralPath $attest -Value 'hypervisor=hyper-v' -Encoding ascii
  $env:TIPPY_HYPERVISOR_ATTESTATION = $attest
  Set-Content -LiteralPath $auth -Value "tippy-isolated-auth|v1|$future|nonceABC12" -Encoding ascii
  $env:TIPPY_ISOLATED_AUTH_PATH = $auth
  ExpectReason 'allow_all_present' (Get-TippyDestructiveGateDenialReason) $null

  Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}
finally {
  foreach ($k in $keys) {
    if ($null -eq $saved[$k] -or $saved[$k] -eq '') {
      Remove-Item "Env:$k" -ErrorAction SilentlyContinue
    } else {
      Set-Item "Env:$k" $saved[$k]
    }
  }
}

if ($failed -gt 0) {
  Write-Host "FAILED $failed"
  exit 1
}
Write-Host 'ALL_PASS'
exit 0
