# Offline-only unit tests for Tippy-HostMemory.ps1 (fixtures/mocks; no stress, no Tippy launch).
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Tippy-HostMemory.ps1')

$failed = 0
function Expect([string]$name, $actual, $want) {
  if ($actual -ne $want) {
    Write-Host "FAIL $name actual=$actual want=$want"
    $script:failed++
  } else {
    Write-Host "PASS $name"
  }
}
function ExpectApprox([string]$name, [double]$actual, [double]$want, [double]$tol = 0.2) {
  if ([math]::Abs($actual - $want) -gt $tol) {
    Write-Host "FAIL $name actual=$actual want~$want"
    $script:failed++
  } else {
    Write-Host "PASS $name"
  }
}

# Fixture: Gaming-like 32 GiB total, ~21 GiB available, FreeVisible=0 (the bug case).
$total = 32GB
$avail = 21491MB
$freeVisibleBroken = 0
$sample = New-TippyMemorySampleFromFixture -TotalPhysBytes $total -AvailPhysBytes $avail `
  -CommittedBytes (22.5GB) -CommitLimitBytes (60GB) -FreeVisibleBytes $freeVisibleBroken

ExpectApprox 'memPct_from_available_not_100' ([double]$sample.memPct) 34.2 1.0
Expect 'bogus_free_visible_would_be_100' ([double]$sample.bogusFreeVisibleMemPct -eq 100.0) $true
Expect 'corrected_not_equal_bogus' ($sample.memPct -ne $sample.bogusFreeVisibleMemPct) $true
Expect 'band_normal_with_21gb_avail' $sample.pressureBand 'normal'
ExpectApprox 'commit_pct_fixture' ([double]$sample.commitPct) 37.5 1.0

# Pressure bands — same thresholds as Guard (must not weaken).
Expect 'band_critical_avail' (Resolve-TippyPressureBand -MemPct 10 -CommitPct 10 -AvailableMb 1000) 'critical'
Expect 'band_critical_mem' (Resolve-TippyPressureBand -MemPct 92 -CommitPct 10 -AvailableMb 20000) 'critical'
Expect 'band_critical_commit' (Resolve-TippyPressureBand -MemPct 10 -CommitPct 94 -AvailableMb 20000) 'critical'
Expect 'band_high_avail' (Resolve-TippyPressureBand -MemPct 10 -CommitPct 10 -AvailableMb 2000) 'high'
Expect 'band_high_mem' (Resolve-TippyPressureBand -MemPct 88 -CommitPct 10 -AvailableMb 20000) 'high'
Expect 'band_elevated_commit' (Resolve-TippyPressureBand -MemPct 10 -CommitPct 85 -AvailableMb 20000) 'elevated'
Expect 'band_normal' (Resolve-TippyPressureBand -MemPct 34 -CommitPct 38 -AvailableMb 21000) 'normal'

# Pure helpers
ExpectApprox 'mem_pct_half' ([double](Get-TippyMemPctFromAvailable -TotalBytes 8GB -AvailableBytes 4GB)) 50.0 0.1
Expect 'mem_pct_zero_total_null' (Get-TippyMemPctFromAvailable -TotalBytes 0 -AvailableBytes 1) $null
ExpectApprox 'commit_pct_half' ([double](Get-TippyCommitPctFromBytes -CommittedBytes 5GB -CommitLimitBytes 10GB)) 50.0 0.1

# Live smoke (read-only GlobalMemoryStatusEx) — no allocation; just sanity that memPct != 100 when avail is large.
# Skip assertion if host is genuinely critically low.
$live = Get-TippyHostMemorySample
Write-Host ("LIVE memPct=$($live.memPct) availMb=$($live.availableMb) commitPct=$($live.commitPct) cross=$($live.crossCheckOk) band=$($live.pressureBand)")
if ($live.availableMb -gt 8192 -and $live.memPct -ge 99.0) {
  Write-Host 'FAIL live_memPct_stuck_high_despite_large_avail'
  $failed++
} else {
  Write-Host 'PASS live_memPct_sane_vs_avail'
}
if ($live.crossCheckOk -ne $true -and $null -ne $live.counterAvailableMb) {
  Write-Host "FAIL live_cross_check availEx=$($live.availableMb) counter=$($live.counterAvailableMb)"
  $failed++
} else {
  Write-Host 'PASS live_cross_check_or_no_counter'
}

if ($failed -gt 0) {
  Write-Host "FAILED $failed"
  exit 1
}
Write-Host 'ALL_PASS'
exit 0
