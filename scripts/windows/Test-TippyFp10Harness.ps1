# Offline StrictMode harness tests — no Tippy launch, no allocation stress.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Tippy-HostMemory.ps1')
. (Join-Path $PSScriptRoot 'Tippy-Fp10Helpers.ps1')

$failed = 0
function Expect([string]$name, $actual, $want) {
  if ("$actual" -ne "$want") {
    Write-Host "FAIL $name actual=$actual want=$want"
    $script:failed++
  } else { Write-Host "PASS $name" }
}

# --- Array / Count StrictMode (empty, single, multi) ---
$empty = @()
$single = [pscustomobject]@{ pid = 1; kind = 'speech' }
$multi = @(
  [pscustomobject]@{ pid = 1; kind = 'speech' },
  [pscustomobject]@{ pid = 2; kind = 'ocr' }
)
function Get-MockPythonEmpty { return @() }
function Get-MockPythonSingle { return $single }  # PS unwraps single object
function Get-MockPythonMulti { return $multi }

Expect 'count_empty' (Get-TippyArrayCount (Get-MockPythonEmpty)) 0
Expect 'count_single_unwrapped' (Get-TippyArrayCount (Get-MockPythonSingle)) 1
Expect 'count_multi' (Get-TippyArrayCount (Get-MockPythonMulti)) 2

# Mimic the failing FP10 pattern under StrictMode
$py = @(Get-MockPythonSingle)
if ($py.Count -gt 0) {
  $kinds = ($py.kind -join ',')
  Expect 'single_kind_join' $kinds 'speech'
} else { Expect 'single_kind_join' 'fail' 'speech' }

$py0 = @(Get-MockPythonEmpty)
Expect 'empty_count_safe' ($py0.Count -gt 0) False

# --- Worker candidate classification ---
Expect 'shell_not_candidate' (Test-TippyIsWorkerJobCandidate -ProcessName 'tippy-studio-preview') False
Expect 'node_unrelated' (Test-TippyIsWorkerJobCandidate -ProcessName 'node' -CommandLine 'C:\nodejs\node.exe app.js') False
Expect 'node_scanner' (Test-TippyIsWorkerJobCandidate -ProcessName 'node' -CommandLine 'E:\x\tippy-runtime\engine\services\tippy-vod-scanner\src\cli.ts') True
Expect 'python_whisper' (Test-TippyIsWorkerJobCandidate -ProcessName 'python' -CommandLine '...\tippy-runtime\python\speech\... faster_whisper') True
Expect 'ffmpeg_tippy' (Test-TippyIsWorkerJobCandidate -ProcessName 'ffmpeg' -CommandLine 'ffmpeg -i ... tippy-runtime ...') True

# --- JO query state machine (fixture rows; no live Tippy required) ---
$wrong = [pscustomobject]@{ state = 'wrong_process_selection'; containmentFailure = $false }
$notStarted = Resolve-TippyJobContainmentVerdict -QueryRows @($wrong) -WorkersStarted $false
Expect 'verdict_workers_not_started' $notStarted.verdict 'workers_not_started'
Expect 'verdict_workers_not_started_not_fail' $notStarted.containmentFailure False
$emptyRows = Resolve-TippyJobContainmentVerdict -QueryRows @() -WorkersStarted $false
Expect 'verdict_empty_queryrows' $emptyRows.verdict 'workers_not_started'

$wrongOnly = Resolve-TippyJobContainmentVerdict -QueryRows @($wrong) -WorkersStarted $true
Expect 'verdict_wrong_selection' $wrongOnly.verdict 'wrong_process_selection'

$queryFail = Resolve-TippyJobContainmentVerdict -QueryRows @(
  [pscustomobject]@{ state = 'query_failed'; containmentFailure = $false }
) -WorkersStarted $true
Expect 'verdict_query_failed' $queryFail.verdict 'query_failed'
Expect 'query_failed_not_containment' $queryFail.containmentFailure False

$missing = Resolve-TippyJobContainmentVerdict -QueryRows @(
  [pscustomobject]@{ state = 'not_in_job'; containmentFailure = $false }
) -WorkersStarted $true
Expect 'verdict_missing_containment' $missing.verdict 'missing_containment'
Expect 'missing_is_containment_fail' $missing.containmentFailure True

$ok = Resolve-TippyJobContainmentVerdict -QueryRows @(
  [pscustomobject]@{ state = 'limits_ok'; containmentFailure = $false }
) -WorkersStarted $true
Expect 'verdict_limits_ok' $ok.verdict 'limits_ok'

# wrong_process_selection on shell via Query-TippyJobObjectLimits (live PID self is fine)
$self = Query-TippyJobObjectLimits -ProcessId $PID -ProcessName 'tippy-studio-preview' -RoleHint 'shell'
Expect 'query_shell_wrong_selection' $self.state 'wrong_process_selection'
Expect 'shell_not_containment_failure' $self.containmentFailure False

# Live probe of current powershell — usually not in Tippy job → not_in_job or query path
$live = Query-TippyJobObjectLimits -ProcessId $PID -ProcessName 'python' -CommandLine 'tippy-runtime\python\speech\Scripts\python.exe faster_whisper'
Write-Host ("LIVE_PROBE state=$($live.state) raw=$($live.raw)")
if ($live.state -notin @('not_in_job','open_failed','query_failed','limits_ok','limits_mismatch')) {
  Write-Host "FAIL unexpected_live_state $($live.state)"
  $failed++
} else {
  Write-Host 'PASS live_probe_known_state'
}
# 0xC0000004 is NT STATUS_INFO_LENGTH_MISMATCH — map to not_in_job OR query_failed (never limits_ok)
if ($live.raw -match '0xC0000004') {
  if ($live.state -in @('not_in_job','query_failed')) {
    Write-Host "PASS c0000004_mapped_state=$($live.state)"
  } else {
    Write-Host "FAIL c0000004_bad_state=$($live.state)"
    $failed++
  }
} else {
  Write-Host 'PASS c0000004_not_present_on_this_probe'
}

# Harness cancel path (no Tippy running → clean)
$cleanup = Stop-TippyPreviewTree
Expect 'cleanup_clean_when_idle' $cleanup.clean True

# Invoke-TippyHarnessGuard cancels on throw
$threw = $false
try {
  Invoke-TippyHarnessGuard -Script { throw 'mock_monitor_fail' }
} catch {
  $threw = $true
  if ($_.Exception.Message -notmatch 'HARNESS_CANCELLED') {
    Write-Host "FAIL cancel_message $($_.Exception.Message)"
    $failed++
  } else { Write-Host 'PASS harness_cancelled_message' }
}
Expect 'harness_guard_throws' $threw True

# Offline control-flow mock: metrics object with pythonKinds single-element under StrictMode
$m = [pscustomobject]@{
  pythonKinds = @('speech')
  processes = @([pscustomobject]@{ name = 'tippy-studio-preview'; pid = 1 })
  nodeCount = 0; pythonCount = 1; ffmpegCount = 0
}
$heavy = @(ConvertTo-TippyArray $m.pythonKinds | Where-Object { $_ -in @('speech','ocr','siglip','qwen','vision') })
Expect 'heavy_count_one' $heavy.Count 1
$candidates = @(ConvertTo-TippyArray $m.processes | Where-Object { $_.name -in @('ffmpeg','node','python') })
Expect 'no_worker_candidates_from_shell_only' $candidates.Count 0

if ($failed -gt 0) { Write-Host "FAILED $failed"; exit 1 }
Write-Host 'ALL_PASS'
exit 0
