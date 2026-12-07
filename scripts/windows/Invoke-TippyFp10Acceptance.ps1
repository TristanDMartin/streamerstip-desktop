# RETIRED as live acceptance (founder Option 2, Dec 6 2026 9:53 PM ET).
# Live mode REFUSES. Offline StrictMode scenarios remain for CI regression only.
# Live acceptance uses Tippy native Guard telemetry / JO assign / fail-closed paths —
# not this PowerShell harness. Do not patch live mode back without founder auth.
#
# Offline CI: powershell -File Invoke-TippyFp10Acceptance.ps1 -Mode offline -OfflineScenario <name>

[CmdletBinding()]
param(
  [ValidateSet('live', 'offline')]
  [string]$Mode = 'offline',
  [string]$OfflineScenario = 'normal_complete',
  [string]$DesktopRoot = '',
  [string]$OutDir = '',
  [string]$ExpectedExeSha256 = '4D298465C93B0143C9C6D8F97F31B1E2E4FD09A603AC805B1ABBB16DBA564FD0',
  [string]$ExpectedEngineSha = '8ed05a12d64781f146fe07b39170d21fc5a8f65d',
  [string]$FixturePath = 'E:\Tippy-Test-Media\t3-fixtures\fp10-10m-gameplay-commentary.mp4',
  [int]$MaxDiscoverySeconds = 7200
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ($Mode -eq 'live') {
  Write-Host 'RETIRED: PowerShell live FP10 acceptance harness is disabled (founder Option 2).'
  Write-Host 'Use Tippy Studio native Guard telemetry, job lifecycle, and Job Object assign path.'
  Write-Host 'Offline -Mode offline remains for CI StrictMode/control-flow regression only.'
  exit 3
}

if (-not $DesktopRoot) {
  $DesktopRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
}
. (Join-Path $PSScriptRoot 'Tippy-HostMemory.ps1')
. (Join-Path $PSScriptRoot 'Tippy-Fp10Helpers.ps1')

function Write-TippyFp10Log {
  param([string]$Message, [string]$LogPath)
  $line = "$(Get-Date -Format o) $Message"
  if ($LogPath) {
    try { Add-Content -LiteralPath $LogPath -Value $line -ErrorAction SilentlyContinue } catch {}
  }
  Write-Host $line
}

function New-TippyFp10Config {
  param($Mode, $OfflineScenario, $DesktopRoot, $OutDir, $ExpectedExeSha256, $ExpectedEngineSha, $FixturePath, $MaxDiscoverySeconds)
  $exe = Join-Path $DesktopRoot 'src-tauri\target\preview\tippy-studio-preview.exe'
  $runtime = Join-Path (Split-Path $exe) 'tippy-runtime'
  if (-not $OutDir) {
    if ($Mode -eq 'offline') {
      $OutDir = Join-Path $env:TEMP ("tippy-fp10-offline-" + [guid]::NewGuid().ToString('N'))
    } else {
      $OutDir = 'C:\Users\Gaming\AppData\Local\Cursor\AgentStores\cursor_agent_stores\bc-a66b173d-b85b-4d96-bac0-47d1fc41d1b3\files\media\fp10-full-provider'
    }
  }
  New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
  [pscustomobject]@{
    Mode = $Mode
    OfflineScenario = $OfflineScenario
    DesktopRoot = $DesktopRoot
    ExePath = $exe
    RuntimePath = $runtime
    FixturePath = $FixturePath
    ExpectedExeSha256 = $ExpectedExeSha256
    ExpectedEngineSha = $ExpectedEngineSha
    OutDir = $OutDir
    LogPath = (Join-Path $OutDir ("fp10-" + $Mode + "-" + $(if ($OfflineScenario) { $OfflineScenario } else { 'live' }) + ".log"))
    MetricsPath = (Join-Path $OutDir ("fp10-" + $Mode + "-" + $(if ($OfflineScenario) { $OfflineScenario } else { 'live' }) + "-metrics.json"))
    MaxDiscoverySeconds = $MaxDiscoverySeconds
    DataDir = $(if ($Mode -eq 'offline') {
      Join-Path $OutDir 'mock-data'
    } else {
      Join-Path $env:LOCALAPPDATA 'Tippy Studio Preview FP10 FullProvider'
    })
  }
}

function New-TippyFp10LiveDeps {
  param($Config)
  @{
    GetExeSha256 = {
      if (-not (Test-Path -LiteralPath $Config.ExePath)) { throw "Preview exe missing: $($Config.ExePath)" }
      (Get-FileHash -LiteralPath $Config.ExePath -Algorithm SHA256).Hash
    }.GetNewClosure()
    GetEngineSha = {
      $engine = Join-Path $Config.RuntimePath 'engine'
      if (-not (Test-Path -LiteralPath $engine)) { throw 'tippy-runtime engine missing' }
      (git -C $engine rev-parse HEAD).Trim()
    }.GetNewClosure()
    GetHostMemory = { Get-TippyHostMemorySample }
    GetProcessTree = {
      $rows = [System.Collections.Generic.List[object]]::new()
      foreach ($n in @('tippy-studio-preview','node','python','pythonw','ffmpeg','whisper-cli')) {
        Get-Process $n -ErrorAction SilentlyContinue | ForEach-Object {
          $cmd = ''
          try {
            $cim = Get-CimInstance Win32_Process -Filter "ProcessId=$($_.Id)" -ErrorAction SilentlyContinue
            if ($cim -and $cim.CommandLine) { $cmd = [string]$cim.CommandLine }
          } catch {}
          $rows.Add([pscustomobject]@{
            name = [string]$_.ProcessName
            pid = [int]$_.Id
            cmd = $cmd
            workingSetMb = [math]::Round($_.WorkingSet64 / 1MB, 1)
            privateMb = [math]::Round($_.PrivateMemorySize64 / 1MB, 1)
          }) | Out-Null
        }
      }
      # Always flat object array (never nested @()).
      return [object[]]@($rows.ToArray())
    }
    QueryJob = {
      param($pid, $name, $cmd)
      Query-TippyJobObjectLimits -ProcessId $pid -ProcessName $name -CommandLine $cmd
    }
    StartApp = {
      param($cfg)
      New-Item -ItemType Directory -Force -Path $cfg.DataDir | Out-Null
      if (Test-Path -LiteralPath $cfg.DataDir) {
        # Fresh isolated Preview FP10 data only (never Founder).
      }
      @{
        schemaVersion = 1; profile = 'streaming_safe'; crashRecovery = $false; emergencyActive = $false
        uncleanExitCount = 0; restartLoopBlocked = $false; lastIssue = $null
        pressureLevel = 'normal'; updatedAt = (Get-Date).ToUniversalTime().ToString('o')
      } | ConvertTo-Json | Set-Content (Join-Path $cfg.DataDir 'tippy-guard-state.json') -Encoding utf8
      $env:TIPPY_SAFE_STARTUP = '1'
      $env:TIPPY_RESOURCE_PROFILE = 'streaming_safe'
      $env:TIPPY_PARALLEL_LIMIT = '1'
      $env:TIPPY_FFMPEG_THREADS = '1'
      $env:TIPPY_T1_AUTOMATION = '1'
      $env:TIPPY_CANONICAL_SESSION_AUTHORIZE = '1'
      $env:TIPPY_DATA_DIR = $cfg.DataDir
      $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $cfg.DataDir 'webview'
      $env:TIPPY_PACKAGED_RUNTIME = $cfg.RuntimePath
      $env:TIPPY_STREAMERSTIP_REACT_ROOT = Join-Path $cfg.RuntimePath 'engine'
      Remove-Item Env:TIPPY_GUARD_SIMULATE -ErrorAction SilentlyContinue
      Start-Process -FilePath $cfg.ExePath -WorkingDirectory (Split-Path $cfg.ExePath)
      # Wait canonical preflight
      $pf = Join-Path $cfg.DataDir 'canonical-preflight.json'
      $deadline = (Get-Date).AddSeconds(45)
      while ((Get-Date) -lt $deadline) {
        if (Test-Path -LiteralPath $pf) { break }
        Start-Sleep -Milliseconds 400
      }
      if (-not (Test-Path -LiteralPath $pf)) { throw 'canonical-preflight.json missing' }
      $j = Get-Content -LiteralPath $pf -Raw | ConvertFrom-Json
      if ($j.selectedEngine -ne 'canonical' -or -not $j.canonicalIntelligence.canRun) {
        throw "canonical not ready engine=$($j.selectedEngine)"
      }
      return $true
    }.GetNewClosure()
    BeginImport = {
      param($cfg)
      # Live Browse Files is operator/UI automation — signal file for T1 navigate + note.
      # For live acceptance, external driver may complete Browse; here write import intent marker.
      Set-Content -LiteralPath (Join-Path $cfg.DataDir 'fp10-import-target.txt') -Value $cfg.FixturePath -Encoding utf8
      # Require fixture present
      if (-not (Test-Path -LiteralPath $cfg.FixturePath)) { throw "fixture missing $($cfg.FixturePath)" }
      return $true
    }.GetNewClosure()
    IsDiscoveryComplete = {
      param($cfg)
      $proj = Get-ChildItem -Path $cfg.DataDir -Recurse -Filter 'project.json' -ErrorAction SilentlyContinue |
        Select-Object -First 1
      if (-not $proj) { return $false }
      try {
        $p = Get-Content -LiteralPath $proj.FullName -Raw | ConvertFrom-Json
        $jobs = @(ConvertTo-TippyArray $p.jobs)
        $done = @($jobs | Where-Object {
          $t = if ($_.type) { $_.type } elseif ($_.job_type) { $_.job_type } else { $_.jobType }
          $t -eq 'canonical_vod_job' -and $_.state -in @('completed','succeeded','done')
        })
        return ($done.Count -gt 0)
      } catch { return $false }
    }.GetNewClosure()
    StopApp = { Stop-TippyPreviewTree }
    Sleep = { param($sec) Start-Sleep -Seconds $sec }
  }
}

function New-TippyFp10OfflineDeps {
  param(
    [Parameter(Mandatory)][string]$Scenario,
    $Config
  )
  $state = @{
    tick = 0
    started = $false
    imported = $false
    cleaned = $false
    processPattern = 'multi'
    expectContainmentFail = ($Scenario -eq 'containment_fail')
    expectMonitorFail = ($Scenario -eq 'monitor_fail')
    expectCancel = ($Scenario -eq 'cancel_midway')
  }
  switch -Regex ($Scenario) {
    'empty_procs' { $state.processPattern = 'empty' }
    'single_proc' { $state.processPattern = 'single' }
    'multi_procs|normal_complete|monitor_fail|containment_fail|cancel_midway' { $state.processPattern = 'multi' }
    'null_procs' { $state.processPattern = 'null' }
    'nested_array_procs' { $state.processPattern = 'nested' }
  }

  @{
    GetExeSha256 = { $Config.ExpectedExeSha256 }.GetNewClosure()
    GetEngineSha = { $Config.ExpectedEngineSha }.GetNewClosure()
    GetHostMemory = {
      if ($state.expectMonitorFail -and $state.tick -ge 2) {
        throw 'mock_monitor_pressure_failure'
      }
      $mem = 34.0 + ($state.tick * 0.1)
      $avail = 21000 - ($state.tick * 10)
      $commit = 37.0 + ($state.tick * 0.05)
      [pscustomobject]@{
        memPct = $mem; availableMb = $avail; commitPct = $commit; commitMb = 22000
        pressureBand = (Resolve-TippyPressureBand -MemPct $mem -CommitPct $commit -AvailableMb $avail)
        crossCheckOk = $true; source = 'mock'
      }
    }.GetNewClosure()
    GetProcessTree = {
      switch ($state.processPattern) {
        'null' { return $null }
        'empty' { return [object[]]@() }
        'single' {
          return [object[]]@(
            [pscustomobject]@{ name = 'python'; pid = 101; cmd = 'E:\tippy-runtime\python\speech\Scripts\python.exe faster_whisper'; workingSetMb = 200; privateMb = 180 }
          )
        }
        'nested' { return ,@([object[]]@()) }
        default {
          return [object[]]@(
            [pscustomobject]@{ name = 'tippy-studio-preview'; pid = 1; cmd = 'tippy-studio-preview.exe'; workingSetMb = 80; privateMb = 70 },
            [pscustomobject]@{ name = 'python'; pid = 101; cmd = 'E:\tippy-runtime\python\speech\Scripts\python.exe faster_whisper'; workingSetMb = 400; privateMb = 350 },
            [pscustomobject]@{ name = 'python'; pid = 102; cmd = 'E:\tippy-runtime\python\ocr\Scripts\python.exe paddle_ocr'; workingSetMb = 300; privateMb = 280 },
            [pscustomobject]@{ name = 'ffmpeg'; pid = 201; cmd = 'ffmpeg -i tippy-runtime scanner-work'; workingSetMb = 100; privateMb = 90 },
            [pscustomobject]@{ name = 'node'; pid = 301; cmd = 'node E:\tippy-runtime\engine\services\tippy-vod-scanner\src\cli.ts'; workingSetMb = 150; privateMb = 140 }
          )
        }
      }
    }.GetNewClosure()
    QueryJob = {
      param($pid, $name, $cmd)
      if (-not (Test-TippyIsWorkerJobCandidate -ProcessName $name -CommandLine $cmd)) {
        return [pscustomobject]@{
          pid = $pid; processName = $name; state = 'wrong_process_selection'
          containmentFailure = $false; raw = 'state=wrong_process_selection'
          processLimitBytes = $null; jobLimitBytes = $null; note = 'shell'
        }
      }
      if ($state.expectContainmentFail) {
        return [pscustomobject]@{
          pid = $pid; processName = $name; state = 'not_in_job'
          containmentFailure = $false; raw = 'state=not_in_job;via=mock'
          processLimitBytes = $null; jobLimitBytes = $null; note = 'mock missing'
        }
      }
      return [pscustomobject]@{
        pid = $pid; processName = $name; state = 'limits_ok'
        containmentFailure = $false
        raw = 'state=limits_read;hasProcessMemLimit=True;hasJobMemLimit=True;processMemoryLimitBytes=8589934592;jobMemoryLimitBytes=10737418240'
        processLimitBytes = [uint64]8589934592; jobLimitBytes = [uint64]10737418240; note = 'mock ok'
      }
    }.GetNewClosure()
    StartApp = {
      param($cfg)
      New-Item -ItemType Directory -Force -Path $cfg.DataDir | Out-Null
      $state.started = $true
      return $true
    }.GetNewClosure()
    BeginImport = {
      param($cfg)
      $state.imported = $true
      return $true
    }.GetNewClosure()
    IsDiscoveryComplete = {
      param($cfg)
      if ($state.expectCancel) { return $false }
      return ($state.tick -ge 3 -and -not $state.expectContainmentFail -and -not $state.expectMonitorFail)
    }.GetNewClosure()
    StopApp = {
      $state.cleaned = $true
      [pscustomobject]@{ tippyLeft = 0; webviewLeft = 0; clean = $true; mock = $true }
    }.GetNewClosure()
    Sleep = {
      param($sec)
      $state.tick++
    }.GetNewClosure()
    _State = $state
  }
}

function Invoke-TippyFp10AcceptanceCore {
  param(
    [Parameter(Mandatory)]$Deps,
    [Parameter(Mandatory)]$Config
  )
  $log = $Config.LogPath
  $result = [ordered]@{
    mode = $Config.Mode; scenario = $Config.OfflineScenario
    status = 'INCOMPLETE'; safeStop = $false; safeStopReason = $null
    exeSha256 = $null; engineSha = $null
    joRows = @(); joVerdict = $null
    samples = @(); providers = @(); cleanup = $null
  }

  try {
    Write-TippyFp10Log "BEGIN mode=$($Config.Mode) scenario=$($Config.OfflineScenario)" $log

    # --- Preflight ---
    $exeSha = & $Deps.GetExeSha256
    $result.exeSha256 = $exeSha
    if ($exeSha -ne $Config.ExpectedExeSha256) {
      throw "exe sha mismatch $exeSha"
    }
    $engineSha = & $Deps.GetEngineSha
    $result.engineSha = $engineSha
    if ($engineSha -ne $Config.ExpectedEngineSha) {
      throw "engine sha mismatch $engineSha"
    }
    $baseline = & $Deps.GetHostMemory
    Write-TippyFp10Log "baseline memPct=$($baseline.memPct) avail=$($baseline.availableMb) commit%=$($baseline.commitPct) band=$($baseline.pressureBand)" $log
    if ($baseline.pressureBand -in @('high', 'critical')) {
      throw "STOP: baseline pressure $($baseline.pressureBand)"
    }

    # Flatten process tree BEFORE property access (StrictMode).
    $procs = @(ConvertTo-TippyProcessArray (& $Deps.GetProcessTree))
    Write-TippyFp10Log "preflight_procs count=$($procs.Count)" $log
    $app = @($procs | Where-Object { $_.name -eq 'tippy-studio-preview' } | Select-Object -First 1)
    Write-TippyFp10Log "preflight_app_rows=$($app.Count)" $log

    # --- Start + import ---
    [void](& $Deps.StartApp $Config)
    Write-TippyFp10Log 'app_started' $log
    [void](& $Deps.BeginImport $Config)
    Write-TippyFp10Log 'import_begun' $log

    $workersStarted = $false
    $joRows = @()
    $joDone = $false
    # Offline: Sleep is a mock tick (no wall clock). Live: wall-clock deadline.
    $maxTicks = if ($Config.Mode -eq 'offline') { [math]::Max(8, [math]::Min(20, $Config.MaxDiscoverySeconds)) } else { [int]::MaxValue }
    $deadline = (Get-Date).AddSeconds($Config.MaxDiscoverySeconds)
    $ticks = 0
    $complete = $false

    while ($true) {
      if ($Config.Mode -eq 'offline') {
        if ($ticks -ge $maxTicks) { break }
      } elseif ((Get-Date) -ge $deadline) {
        break
      }
      $mem = & $Deps.GetHostMemory
      if ($mem.pressureBand -in @('high', 'critical')) {
        throw "STOP: Guard pressure $($mem.pressureBand) avail=$($mem.availableMb)"
      }
      $procs = @(ConvertTo-TippyProcessArray (& $Deps.GetProcessTree))
      $result.samples += [pscustomobject]@{
        memPct = $mem.memPct; availableMb = $mem.availableMb; commitPct = $mem.commitPct
        pressureBand = $mem.pressureBand; procCount = $procs.Count; tick = $ticks
      }

      $workers = @($procs | Where-Object {
        Test-TippyIsWorkerJobCandidate -ProcessName $_.name -CommandLine ([string]$_.cmd)
      })
      if ($workers.Count -gt 0) {
        $workersStarted = $true
        $result.providers = @($workers | ForEach-Object {
          if ($_.cmd -match 'faster.?whisper|speech') { 'fasterWhisper' }
          elseif ($_.cmd -match 'paddle_ocr|ocr') { 'rapidOcr' }
          elseif ($_.cmd -match 'siglip') { 'siglip' }
          elseif ($_.cmd -match 'yunet') { 'yunet' }
          elseif ($_.cmd -match 'qwen') { 'qwen' }
          elseif ($_.name -eq 'ffmpeg') { 'ffmpeg' }
          elseif ($_.name -eq 'node') { 'scannerNode' }
          else { $_.name }
        } | Sort-Object -Unique)

        if (-not $joDone) {
          foreach ($w in $workers) {
            $q = & $Deps.QueryJob $w.pid $w.name $w.cmd
            $joRows += $q
            Write-TippyFp10Log "JO_QUERY name=$($w.name) pid=$($w.pid) state=$($q.state)" $log
          }
          $joDone = $true
          $verdict = Resolve-TippyJobContainmentVerdict -QueryRows $joRows -WorkersStarted $true
          $result.joVerdict = $verdict
          Write-TippyFp10Log "JO_VERDICT $($verdict.verdict) containmentFailure=$($verdict.containmentFailure)" $log
          if ($verdict.containmentFailure) {
            throw "STOP: missing_containment ($($verdict.verdict))"
          }
        }
      } else {
        Write-TippyFp10Log 'JO_QUERY workers_not_started' $log
      }

      if (& $Deps.IsDiscoveryComplete $Config) {
        $complete = $true
        break
      }
      & $Deps.Sleep 1
      $ticks++
    }

    $result.joRows = @($joRows)
    if (-not $result.joVerdict) {
      $result.joVerdict = Resolve-TippyJobContainmentVerdict -QueryRows $joRows -WorkersStarted $workersStarted
    }

    if (-not $complete) {
      throw 'Discovery did not complete before deadline'
    }
    $result.status = 'PASS'
    Write-TippyFp10Log 'discovery_complete' $log
  } catch {
    $result.safeStop = $true
    $result.safeStopReason = $_.Exception.Message
    $result.status = 'SAFE_STOP'
    Write-TippyFp10Log "SAFE_STOP $($_.Exception.Message)" $log
  } finally {
    $result.cleanup = & $Deps.StopApp
    Write-TippyFp10Log "cleanup clean=$($result.cleanup.clean)" $log
  }

  ($result | ConvertTo-Json -Depth 8) | Set-Content -LiteralPath $Config.MetricsPath -Encoding utf8
  Write-TippyFp10Log "END status=$($result.status) metrics=$($Config.MetricsPath)" $log
  return [pscustomobject]$result
}

# --- Entry ---
$Config = New-TippyFp10Config -Mode $Mode -OfflineScenario $OfflineScenario -DesktopRoot $DesktopRoot `
  -OutDir $OutDir -ExpectedExeSha256 $ExpectedExeSha256 -ExpectedEngineSha $ExpectedEngineSha `
  -FixturePath $FixturePath -MaxDiscoverySeconds $MaxDiscoverySeconds

if ($Mode -eq 'offline') {
  $Deps = New-TippyFp10OfflineDeps -Scenario $OfflineScenario -Config $Config
} else {
  $Deps = New-TippyFp10LiveDeps -Config $Config
}

$final = Invoke-TippyFp10AcceptanceCore -Deps $Deps -Config $Config
if ($final.status -eq 'PASS') {
  exit 0
}
# SAFE_STOP is expected exit 2 for failure scenarios; offline scenarios assert expected status in runner.
exit 2
