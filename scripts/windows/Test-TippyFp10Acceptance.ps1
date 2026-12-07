# Required CI: run the REAL Invoke-TippyFp10Acceptance.ps1 entry point offline under StrictMode.
# Mocks injected only via -Mode offline -OfflineScenario (same script/params as live).
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$entry = Join-Path $PSScriptRoot 'Invoke-TippyFp10Acceptance.ps1'
$outRoot = Join-Path $env:TEMP ("tippy-fp10-ci-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $outRoot | Out-Null
$summary = Join-Path $outRoot 'scenario-summary.jsonl'
$failed = 0

$scenarios = @(
  @{ name = 'normal_complete'; expectStatus = 'PASS'; expectExit = 0 },
  @{ name = 'empty_procs'; expectStatus = 'PASS'; expectExit = 0 },
  @{ name = 'single_proc'; expectStatus = 'PASS'; expectExit = 0 },
  @{ name = 'multi_procs'; expectStatus = 'PASS'; expectExit = 0 },
  @{ name = 'null_procs'; expectStatus = 'PASS'; expectExit = 0 },
  @{ name = 'nested_array_procs'; expectStatus = 'PASS'; expectExit = 0 },
  @{ name = 'monitor_fail'; expectStatus = 'SAFE_STOP'; expectExit = 2 },
  @{ name = 'containment_fail'; expectStatus = 'SAFE_STOP'; expectExit = 2 },
  @{ name = 'cancel_midway'; expectStatus = 'SAFE_STOP'; expectExit = 2 }
)

foreach ($sc in $scenarios) {
  $scenarioOut = Join-Path $outRoot $sc.name
  New-Item -ItemType Directory -Force -Path $scenarioOut | Out-Null
  $logCapture = Join-Path $scenarioOut 'runner.log'
  Write-Host "=== SCENARIO $($sc.name) ==="
  $p = Start-Process -FilePath 'powershell.exe' -ArgumentList @(
    '-NoProfile', '-ExecutionPolicy', 'Bypass',
    '-File', $entry,
    '-Mode', 'offline',
    '-OfflineScenario', $sc.name,
    '-OutDir', $scenarioOut,
    '-MaxDiscoverySeconds', '30'
  ) -Wait -PassThru -NoNewWindow -RedirectStandardOutput $logCapture -RedirectStandardError (Join-Path $scenarioOut 'runner.err.log')
  $code = $p.ExitCode
  $metricsPath = Get-ChildItem $scenarioOut -Filter '*-metrics.json' | Select-Object -First 1
  $status = $null
  $cleanupClean = $null
  if ($metricsPath) {
    $m = Get-Content -LiteralPath $metricsPath.FullName -Raw | ConvertFrom-Json
    $status = [string]$m.status
    $cleanupClean = $m.cleanup.clean
  }
  $ok = ($code -eq $sc.expectExit) -and ($status -eq $sc.expectStatus) -and ($cleanupClean -eq $true)
  $line = [ordered]@{
    scenario = $sc.name; exitCode = $code; expectExit = $sc.expectExit
    status = $status; expectStatus = $sc.expectStatus; cleanupClean = $cleanupClean; pass = $ok
    log = $logCapture; metrics = $(if ($metricsPath) { $metricsPath.FullName } else { $null })
  }
  ($line | ConvertTo-Json -Compress) | Add-Content -LiteralPath $summary
  if ($ok) {
    Write-Host "PASS $($sc.name) exit=$code status=$status"
  } else {
    Write-Host "FAIL $($sc.name) exit=$code status=$status expectExit=$($sc.expectExit) expectStatus=$($sc.expectStatus) clean=$cleanupClean"
    if (Test-Path $logCapture) { Get-Content $logCapture -Tail 20 | ForEach-Object { Write-Host "  $_" } }
    $err = Join-Path $scenarioOut 'runner.err.log'
    if (Test-Path $err) { Get-Content $err -Tail 20 | ForEach-Object { Write-Host "  ERR $_" } }
    $failed++
  }
}

Write-Host "SUMMARY $summary"
Get-Content -LiteralPath $summary | ForEach-Object { Write-Host "EVIDENCE $_" }
# Durable evidence copy (agent media + workspace artifacts when present)
$media = 'C:\Users\Gaming\AppData\Local\Cursor\AgentStores\cursor_agent_stores\bc-a66b173d-b85b-4d96-bac0-47d1fc41d1b3\files\media\fp10-full-provider'
if (Test-Path (Split-Path $media -Parent)) {
  New-Item -ItemType Directory -Force -Path $media | Out-Null
  Copy-Item $summary (Join-Path $media 'offline-scenario-summary.jsonl') -Force
  Copy-Item $outRoot (Join-Path $media 'offline-scenario-runs') -Recurse -Force -ErrorAction SilentlyContinue
}
if ($failed -gt 0) {
  Write-Host "FAILED $failed"
  exit 1
}
Write-Host 'ALL_SCENARIOS_PASS'
exit 0
