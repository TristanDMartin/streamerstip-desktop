# Offline replay on cached T3 library-rows — no recording analysis.
# Applies the desktop editorial_bounds rule (content social, else full if social << full).
$ErrorActionPreference = 'Stop'
$job = 'C:\Users\Gaming\AppData\Local\Tippy Studio Preview Canonical T3\projects\proj_ce7240aa67b749f8a0aefc2eee1fdc0a\derived\media_a139cc951b1844218cc0c6656d22820f\scanner-work\jobs\cd12eba9903e3d162bd40b2cc2dca56c8e5be032bbd8e76b0e026755398f0b45'
$lib = Join-Path $job 'library-rows.json'
if (-not (Test-Path -LiteralPath $lib)) { throw "cached library-rows missing: $lib" }

function Select-Bounds($row) {
  $versions = @($row.editorial.versions)
  $social = $versions | Where-Object { $_.id -eq 'social' } | Select-Object -First 1
  $full = $versions | Where-Object { $_.id -eq 'full' } | Select-Object -First 1
  $quick = $versions | Where-Object { $_.id -eq 'quick' } | Select-Object -First 1
  if ($social -and $full) {
    $sd = [double]$social.endSec - [double]$social.startSec
    $fd = [double]$full.endSec - [double]$full.startSec
    $content = $social.boundary -eq 'content'
    if ($content -or $fd -le 0 -or $sd -ge $fd * 0.6) {
      return @{ start = [double]$social.startSec; end = [double]$social.endSec; pick = 'social' }
    }
    return @{ start = [double]$full.startSec; end = [double]$full.endSec; pick = 'full' }
  }
  if ($social) { return @{ start = [double]$social.startSec; end = [double]$social.endSec; pick = 'social' } }
  if ($full) { return @{ start = [double]$full.startSec; end = [double]$full.endSec; pick = 'full' } }
  if ($quick) { return @{ start = [double]$quick.startSec; end = [double]$quick.endSec; pick = 'quick' } }
  return @{ start = [double]$row.startSec; end = [double]$row.endSec; pick = 'raw' }
}

$doc = Get-Content -LiteralPath $lib -Raw | ConvertFrom-Json
$transcript = Get-Content -LiteralPath (Join-Path $job 'transcript.json') -Raw | ConvertFrom-Json
$rows = @($doc.rows)
$report = foreach ($row in $rows) {
  $b = Select-Bounds $row
  [pscustomobject]@{
    id = ($row.id -replace '^job-[^-]+-', '')
    outcome = $row.outcome
    nominated = '{0:n1}-{1:n1}' -f $row.startSec, $row.endSec
    pick = $b.pick
    remapped = '{0:n2}-{1:n2}' -f $b.start, $b.end
    durSec = [math]::Round($b.end - $b.start, 2)
  }
}
$first = $report | Where-Object { $_.id -like '*6500' -and $_.outcome -eq 'recommended' } | Select-Object -First 1
if (-not $first) { throw 'recommended local-gaming-6500 missing in cache' }
if ($first.durSec -lt 9.0) {
  throw "FAIL: remapped first Recommended still short ($($first.durSec)s); expected ~10s full window"
}
$wordItems = @($transcript.sourceWords)
if ($wordItems.Count -lt 10) { throw "FAIL: cached transcript missing sourceWords for caption mapping (n=$($wordItems.Count))" }
$passages = @($transcript.passages)
$inClip = $passages | Where-Object { $_.endSec -gt $first.remapped.Split('-')[0] -and $_.startSec -lt $first.remapped.Split('-')[1] }
# Remap string uses n2 — parse from object instead
$firstRow = $rows | Where-Object { $_.id -like '*6500' -and $_.outcome -eq 'recommended' } | Select-Object -First 1
$bounds = Select-Bounds $firstRow
$captionPassages = $passages | Where-Object { $_.endSec -gt $bounds.start -and $_.startSec -lt $bounds.end }
if ($captionPassages.Count -lt 1) { throw 'FAIL: no transcript passages overlap remapped bounds' }

Write-Host 'OFFLINE REMAP PASS'
$report | Format-Table -AutoSize
Write-Host ("first Recommended pick={0} {1:n2}-{2:n2} ({3}s) captionPassages={4}" -f $bounds.pick, $bounds.start, $bounds.end, ([math]::Round($bounds.end-$bounds.start,2)), $captionPassages.Count)
exit 0
