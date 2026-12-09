# Shared FP10 / monitoring harness helpers (StrictMode-safe).
# Dot-source after Tippy-HostMemory.ps1.

Set-StrictMode -Version Latest

function ConvertTo-TippyArray {
  param($Value)
  if ($null -eq $Value) { return @() }
  return @($Value)
}

function ConvertTo-TippyProcessArray {
  # Flatten null / empty / single / multi / nested-array process list results for StrictMode.
  param($Value)
  $flat = [System.Collections.Generic.List[object]]::new()
  foreach ($item in @($Value)) {
    if ($null -eq $item) { continue }
    if ($item -is [string]) { continue }
    $isList = ($item -is [System.Array]) -or ($item -is [System.Collections.IList] -and -not ($item -is [string]))
    # PSCustomObject is not IList; arrays of processes are.
    if ($item -is [System.Array]) {
      foreach ($inner in @($item)) {
        if ($null -eq $inner) { continue }
        if ($inner -is [System.Array]) { continue }
        try {
          if ($inner.PSObject.Properties['name']) { $flat.Add($inner) | Out-Null }
        } catch {}
      }
      continue
    }
    try {
      if ($item.PSObject.Properties['name']) { $flat.Add($item) | Out-Null }
    } catch {}
  }
  return [object[]]@($flat.ToArray())
}

function Get-TippyArrayCount {
  param($Value)
  return @(ConvertTo-TippyArray $Value).Count
}

function Stop-TippyPreviewTree {
  # Controlled cancel: Preview + tippy-runtime / scanner children only (not system-wide).
  Get-Process tippy-studio-preview -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 400
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object {
      $_.CommandLine -and (
        $_.CommandLine -match 'webview-exe-name=tippy-studio-preview' -or
        $_.CommandLine -match 'tippy-runtime' -or
        $_.CommandLine -match 'tippy-vod-scanner' -or
        ($_.Name -match '^(ffmpeg|ffprobe)\.exe$' -and $_.CommandLine -match '(?i)tippy|scanner-work|Tippy')
      )
    } |
    ForEach-Object {
      Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    }
  Start-Sleep -Milliseconds 400
  $left = @(Get-Process tippy-studio-preview -ErrorAction SilentlyContinue)
  $wv = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    $_.CommandLine -and $_.CommandLine -match 'webview-exe-name=tippy-studio-preview'
  })
  [pscustomobject]@{ tippyLeft = $left.Count; webviewLeft = $wv.Count; clean = ($left.Count -eq 0 -and $wv.Count -eq 0) }
}

function Invoke-TippyHarnessGuard {
  param(
    [Parameter(Mandatory)][scriptblock]$Script,
    [scriptblock]$OnFailure = $null
  )
  try {
    & $Script
  } catch {
    if ($OnFailure) { & $OnFailure $_ }
    $cleanup = Stop-TippyPreviewTree
    throw "HARNESS_CANCELLED: $($_.Exception.Message); cleanup tippyLeft=$($cleanup.tippyLeft) webviewLeft=$($cleanup.webviewLeft)"
  }
}
