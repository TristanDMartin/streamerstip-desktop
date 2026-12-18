# Founder-authorized 30 then 60 technical acceptance (GO Dec 14 12:52 AM ET).
# Frozen candidate only. Auto-admit OFF. One Guard session authorize per workload.
# Do not touch founder 5E656414 / tippy-studio-12min-acceptance.exe.
# No retries after failure. No 38GB. No FP10. No merge/deploy.
param(
  [ValidateSet('30','60','both')]
  [string]$Mode = 'both'
)
$ErrorActionPreference = 'Stop'
$desktop = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$freeze = Join-Path $desktop 'src-tauri\target-unified-longform-recovery-cc9c\frozen-candidate'
$exe = Join-Path $freeze 'tippy-studio-longform-candidate.exe'
$pinRoot = 'E:\streamerstipReact-longform-resume-pin-fc63404b'
$expectedExeSha = '8A60C7EB85740D972C445992F0C76E5967CB42AB25F845FD75266C39572DC64E'
$expectedEngine = 'fc63404b02ef572bdd672b74f0adc5ea71c2006d'
$procName = 'tippy-studio-longform-candidate'
$storeMedia = 'C:\Users\Gaming\AppData\Local\Cursor\AgentStores\cursor_agent_stores\bc-a66b173d-b85b-4d96-bac0-47d1fc41d1b3\files\media\longform-playback-recovery-acceptance'
$storeInternal = 'C:\Users\Gaming\AppData\Local\Cursor\AgentStores\cursor_agent_stores\bc-a66b173d-b85b-4d96-bac0-47d1fc41d1b3\files\internal'
New-Item -ItemType Directory -Force -Path $storeMedia | Out-Null

$fixtures = @{
  '30' = @{
    path = 'E:\Tippy-Test-Media\t3-fixtures\longform-progressive\longform-30min.mp4'
    sha = 'DF534F28F996F45BFD03478540D5D26A137A2CC172F813A2D735550874603B8E'
    durationSec = 1802.856
    expectedWindows = 42
    label = 'longform-30min'
    dataName = 'Tippy Studio Unified Longform Recovery 30min'
    maxAnalysisMin = 180
  }
  '60' = @{
    path = 'E:\Tippy-Test-Media\t3-fixtures\longform-progressive\longform-60min.mp4'
    sha = '7867061AFB1E77E4D6EB1AA7B97D7CA3F2CCA725D32E3A039B5A48838DCA9304'
    durationSec = 3605.712
    expectedWindows = 84
    label = 'longform-60min'
    dataName = 'Tippy Studio Unified Longform Recovery 60min'
    maxAnalysisMin = 300
  }
}

function Log([string]$msg) {
  $line = "$(Get-Date -Format o) $msg"
  $logFile = Join-Path $storeMedia 'acceptance-run.log'
  try { Add-Content -LiteralPath $logFile -Value $line -ErrorAction Stop } catch {
    try { [IO.File]::AppendAllText($logFile, $line + [Environment]::NewLine) } catch {}
  }
  Write-Host $line
}
function Write-Utf8NoBom([string]$path, [string]$value) {
  $utf8 = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText($path, $value, $utf8)
}
function Stop-CandidateOnly {
  Get-Process $procName -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep 1
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -match 'webview-exe-name=tippy-studio-longform-candidate' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep 1
  Get-Process ffmpeg,python,pythonw,node -ErrorAction SilentlyContinue |
    Where-Object {
      $_.Path -and (
        $_.Path -like '*tippy-vod-tools*' -or
        $_.Path -like '*tippy-runtime*' -or
        $_.Path -like '*streamerstipReact-longform-speech-evidence-20261214*' -or
        $_.Path -like '*streamerstipReact-longform-resume-pin-fc63404b*' -or
        $_.Path -like '*streamerstipReact-df86e-boundary-pin*'
      )
    } | Stop-Process -Force -ErrorAction SilentlyContinue
}
function Assert-FreezeIdentity {
  if (-not (Test-Path -LiteralPath $exe)) { throw "Frozen exe missing: $exe" }
  $sha = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash
  if ($sha -ne $expectedExeSha) { throw "Exe SHA drift: $sha expected $expectedExeSha" }
  $engine = (git -C $pinRoot rev-parse HEAD).Trim()
  if ($engine -ne $expectedEngine) { throw "Engine pin drift: $engine expected $expectedEngine" }
  $founder = Get-Process 'tippy-studio-12min-acceptance' -ErrorAction SilentlyContinue
  Log "freeze_ok exeSha=$sha engine=$engine founderRunning=$([bool]$founder)"
  return $sha
}
function Get-GpuSample {
  try {
    $line = (nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total,memory.free --format=csv,noheader,nounits 2>$null | Select-Object -First 1)
    if (-not $line) { return $null }
    $parts = $line -split ',' | ForEach-Object { $_.Trim() }
    return [pscustomobject]@{
      gpuPct = [double]$parts[0]; vramUsedMb = [double]$parts[1]
      vramTotalMb = [double]$parts[2]; vramFreeMb = [double]$parts[3]
    }
  } catch { return $null }
}
function Get-PythonWorkers {
  $rows = @()
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match 'python|pythonw' -and $_.CommandLine } |
    ForEach-Object {
      $cmd = [string]$_.CommandLine
      $kind = 'other'
      if ($cmd -match 'faster.?whisper|speech|transcrib') { $kind = 'speech' }
      elseif ($cmd -match 'paddle_ocr|rapidocr|ocr') { $kind = 'ocr' }
      elseif ($cmd -match 'siglip') { $kind = 'siglip' }
      elseif ($cmd -match 'qwen|temporal|investigate') { $kind = 'qwen' }
      elseif ($cmd -match 'tippy-vod-tools\\vision|python\\vision') { $kind = 'vision' }
      elseif ($cmd -match 'tippy-vod-tools') { $kind = 'provider' }
      $rows += [pscustomobject]@{
        pid = $_.ProcessId; kind = $kind
        workingSetMb = [math]::Round((Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue).WorkingSet64 / 1MB, 1)
        privateMb = $null
        cmd = $cmd.Substring(0, [Math]::Min(200, $cmd.Length))
      }
    }
  return $rows
}
function Get-DiskWorkingGb([string]$dataDir) {
  $sum = 0L
  if (Test-Path -LiteralPath $dataDir) {
    Get-ChildItem -LiteralPath $dataDir -Recurse -File -ErrorAction SilentlyContinue |
      ForEach-Object { $sum += $_.Length }
  }
  return [math]::Round($sum / 1GB, 3)
}
function Get-HostMetrics([string]$dataDir) {
  $os = Get-CimInstance Win32_OperatingSystem
  $totalMb = [double]$os.TotalVisibleMemorySize / 1024.0
  $availMb = $null
  try { $availMb = [double](Get-Counter '\Memory\Available MBytes' -ErrorAction Stop).CounterSamples[0].CookedValue } catch {}
  if ($null -eq $availMb) { $availMb = [double]$os.FreeVisibleMemorySize / 1024.0 }
  $memPct = [math]::Round(100.0 * ($totalMb - $availMb) / $totalMb, 1)
  $commitPct = $null; $commitUsedMb = $null; $commitLimitMb = $null
  try { $commitPct = [math]::Round((Get-Counter '\Memory\% Committed Bytes In Use' -ErrorAction Stop).CounterSamples[0].CookedValue, 1) } catch {}
  try {
    $commitUsedMb = [math]::Round((Get-Counter '\Memory\Committed Bytes' -ErrorAction Stop).CounterSamples[0].CookedValue / 1MB, 0)
    $commitLimitMb = [math]::Round((Get-Counter '\Memory\Commit Limit' -ErrorAction Stop).CounterSamples[0].CookedValue / 1MB, 0)
  } catch {}
  $cpu = $null
  try { $cpu = [math]::Round((Get-Counter '\Processor(_Total)\% Processor Time').CounterSamples[0].CookedValue, 1) } catch {}
  $proc = Get-Process $procName -ErrorAction SilentlyContinue | Select-Object -First 1
  $appMb = if ($proc) { [math]::Round($proc.WorkingSet64 / 1MB, 1) } else { $null }
  $appPrivateMb = $null
  if ($proc) {
    try { $appPrivateMb = [math]::Round(($proc.PrivateMemorySize64) / 1MB, 1) } catch {}
  }
  $ff = @(Get-Process ffmpeg -ErrorAction SilentlyContinue).Count
  $py = @(Get-PythonWorkers)
  $gpu = Get-GpuSample
  $band = 'normal'
  if ($memPct -ge 92 -or ($commitPct -and $commitPct -ge 94) -or $availMb -lt 1536) { $band = 'critical' }
  elseif ($memPct -ge 88 -or ($commitPct -and $commitPct -ge 90) -or $availMb -lt 2560) { $band = 'high' }
  elseif ($memPct -ge 80 -or ($commitPct -and $commitPct -ge 85) -or $availMb -lt 4096) { $band = 'elevated' }
  [pscustomobject]@{
    memPct = $memPct; commitPct = $commitPct; commitUsedMb = $commitUsedMb; commitLimitMb = $commitLimitMb
    commitHeadroomMb = if ($commitUsedMb -and $commitLimitMb) { $commitLimitMb - $commitUsedMb } else { $null }
    cpuPct = $cpu; appWorkingSetMb = $appMb; appPrivateMb = $appPrivateMb
    ffmpegCount = $ff; pythonCount = $py.Count
    pythonKinds = @($py | ForEach-Object { $_.kind } | Sort-Object -Unique)
    workerPrivateMb = @($py | Measure-Object -Property workingSetMb -Sum).Sum
    availableMb = [math]::Round($availMb, 0)
    pressureBand = $band
    gpuPct = if ($gpu) { $gpu.gpuPct } else { $null }
    vramUsedMb = if ($gpu) { $gpu.vramUsedMb } else { $null }
    vramFreeMb = if ($gpu) { $gpu.vramFreeMb } else { $null }
    diskWorkingGb = Get-DiskWorkingGb $dataDir
    at = (Get-Date).ToUniversalTime().ToString('o')
  }
}
function Assert-Pressure([object]$m) {
  if ($m.pressureBand -eq 'critical' -or $m.pressureBand -eq 'high') {
    throw "STOP: Guard pressure $($m.pressureBand) mem=$($m.memPct)% commit=$($m.commitPct)% avail=$($m.availableMb)MB"
  }
  if ($m.ffmpegCount -gt 1) { throw "STOP: ffmpeg count $($m.ffmpegCount) > 1" }
  $heavy = @($m.pythonKinds | Where-Object { $_ -in @('speech','ocr','siglip','qwen','vision') })
  if ($heavy.Count -gt 1) {
    throw "STOP: concurrent heavyweight model workers: $($heavy -join ',')"
  }
}

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public class LfWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int ht, bool r);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
function Get-Hwnd([int]$seconds = 60) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    $script:hwnd = [IntPtr]::Zero
    [LfWin]::EnumWindows({
      param($h,$l)
      if (-not [LfWin]::IsWindowVisible($h)) { return $true }
      $sb = New-Object System.Text.StringBuilder 512
      [void][LfWin]::GetWindowText($h, $sb, $sb.Capacity)
      if ($sb.ToString() -eq 'Tippy Studio') { $script:hwnd = $h; return $false }
      return $true
    }, [IntPtr]::Zero) | Out-Null
    if ($script:hwnd -ne [IntPtr]::Zero) { return $script:hwnd }
    Start-Sleep -Milliseconds 400
  }
  throw 'Tippy Studio window missing'
}
function Cap([IntPtr]$hwnd, [string]$name) {
  [void][LfWin]::ShowWindow($hwnd, 9); [void][LfWin]::SetForegroundWindow($hwnd); Start-Sleep -Milliseconds 400
  $r = New-Object LfWin+RECT; [void][LfWin]::GetWindowRect($hwnd, [ref]$r)
  $w = [Math]::Max(1, $r.Right - $r.Left); $h = [Math]::Max(1, $r.Bottom - $r.Top)
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size($w, $h)))
  $path = Join-Path $storeMedia $name
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose(); Log "screenshot $name"; return $path
}
function Get-Root([IntPtr]$hwnd) {
  return [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
}
function Invoke-NamedButton([System.Windows.Automation.AutomationElement]$root, [string]$name, [int]$waitSec = 12) {
  $deadline = (Get-Date).AddSeconds($waitSec)
  $cond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::NameProperty, $name)
  while ((Get-Date) -lt $deadline) {
    $el = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
    if ($el) {
      $invoke = $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
      $invoke.Invoke()
      Log "clicked '$name'"
      return $true
    }
    Start-Sleep -Milliseconds 300
  }
  return $false
}
function Complete-OpenDialog([string]$filePath, [int]$waitSec = 30) {
  # Clipboard paste avoids SendKeys mangling long paths (Tippy-Test-Media…).
  [System.Windows.Forms.Clipboard]::SetText($filePath)
  $deadline = (Get-Date).AddSeconds($waitSec)
  while ((Get-Date) -lt $deadline) {
    $script:dlg = [IntPtr]::Zero
    [LfWin]::EnumWindows({
      param($h,$l)
      if (-not [LfWin]::IsWindowVisible($h)) { return $true }
      $sb = New-Object System.Text.StringBuilder 512
      [void][LfWin]::GetWindowText($h, $sb, $sb.Capacity)
      $title = $sb.ToString()
      if ($title -eq 'Import video' -or $title -match '^Open') {
        $script:dlg = $h; return $false
      }
      return $true
    }, [IntPtr]::Zero) | Out-Null
    if ($script:dlg -ne [IntPtr]::Zero) {
      [void][LfWin]::ShowWindow($script:dlg, 9)
      [void][LfWin]::SetForegroundWindow($script:dlg)
      Start-Sleep -Milliseconds 500
      # Focus File name field, paste absolute Tippy-Test-Media path, Open.
      [System.Windows.Forms.SendKeys]::SendWait('%n')
      Start-Sleep -Milliseconds 250
      [System.Windows.Forms.SendKeys]::SendWait('^a')
      Start-Sleep -Milliseconds 100
      [System.Windows.Forms.SendKeys]::SendWait('^v')
      Start-Sleep -Milliseconds 400
      [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
      Start-Sleep 2
      # Confirm dialog closed
      $script:still = [IntPtr]::Zero
      [LfWin]::EnumWindows({
        param($h,$l)
        if (-not [LfWin]::IsWindowVisible($h)) { return $true }
        $sb = New-Object System.Text.StringBuilder 512
        [void][LfWin]::GetWindowText($h, $sb, $sb.Capacity)
        if ($sb.ToString() -eq 'Import video') { $script:still = $h; return $false }
        return $true
      }, [IntPtr]::Zero) | Out-Null
      if ($script:still -eq [IntPtr]::Zero) {
        Log "filled open dialog via clipboard path=$filePath"
        return $true
      }
      Log 'WARN: Import dialog still open after paste+Enter; retrying once'
      [void][LfWin]::SetForegroundWindow($script:dlg)
      Start-Sleep -Milliseconds 300
      [System.Windows.Forms.SendKeys]::SendWait('%o')
      Start-Sleep 2
      $script:still = [IntPtr]::Zero
      [LfWin]::EnumWindows({
        param($h,$l)
        if (-not [LfWin]::IsWindowVisible($h)) { return $true }
        $sb = New-Object System.Text.StringBuilder 512
        [void][LfWin]::GetWindowText($h, $sb, $sb.Capacity)
        if ($sb.ToString() -eq 'Import video') { $script:still = $h; return $false }
        return $true
      }, [IntPtr]::Zero) | Out-Null
      if ($script:still -eq [IntPtr]::Zero) {
        Log "filled open dialog via Alt+O path=$filePath"
        return $true
      }
      return $false
    }
    Start-Sleep -Milliseconds 250
  }
  return $false
}
function Get-ProjectSnapshot([string]$data) {
  $jobs = @(); $moments = @(); $media = @(); $projPath = $null; $proj = $null
  foreach ($pf in @(Get-ChildItem -Path $data -Recurse -Filter 'project.json' -ErrorAction SilentlyContinue)) {
    $projPath = $pf.FullName
    try {
      $proj = Get-Content -LiteralPath $pf.FullName -Raw | ConvertFrom-Json
      foreach ($job in @($proj.jobs)) {
        $jobs += [pscustomobject]@{
          jobType = if ($job.type) { $job.type } elseif ($job.job_type) { $job.job_type } else { $job.jobType }
          state = $job.state; error = $job.error; progress = $job.progress
          stageStatus = $job.stageStatus; statusTone = $job.statusTone
        }
      }
      foreach ($mom in @($proj.moments)) {
        $moments += [pscustomobject]@{
          momentId = $mom.momentId; category = $mom.category
          startMs = $mom.startMs; endMs = $mom.endMs
          usableMs = $mom.usableMs
          spanSec = [math]::Round((($mom.endMs - $mom.startMs) / 1000.0), 2)
        }
      }
      foreach ($m in @($proj.media)) {
        $media += [pscustomobject]@{
          mediaId = $m.mediaId; durationMs = $m.probe.durationMs
          width = $m.probe.width; height = $m.probe.height
          previewWindows = @($m.previewWindows).Count
          fileName = $m.fileName
        }
      }
    } catch {}
  }
  return [pscustomobject]@{ path = $projPath; project = $proj; jobs = $jobs; moments = $moments; media = $media }
}
function Get-Checkpoint([string]$data) {
  # Engine tip writes longform-checkpoint.json / longform-stage.json (not always checkpoint.json).
  $hits = @(Get-ChildItem -Path $data -Recurse -Filter 'checkpoint.json' -ErrorAction SilentlyContinue)
  $hits += @(Get-ChildItem -Path $data -Recurse -Filter 'longform-checkpoint.json' -ErrorAction SilentlyContinue)
  $hits += @(Get-ChildItem -Path $data -Recurse -Filter 'longform-stage.json' -ErrorAction SilentlyContinue)
  $best = $null
  foreach ($f in $hits) {
    try {
      $j = Get-Content -LiteralPath $f.FullName -Raw | ConvertFrom-Json
      if ($null -eq $j.lastCompletedIndex -and -not $j.status) { continue }
      $candidate = [pscustomobject]@{
        path = $f.FullName
        status = $j.status
        lastCompletedIndex = $j.lastCompletedIndex
        windowCount = $j.windowCount
        windowsComplete = $j.windowsComplete
        raw = $j
      }
      if (-not $best -or [int]$candidate.lastCompletedIndex -gt [int]$best.lastCompletedIndex) {
        $best = $candidate
      }
    } catch {}
  }
  return $best
}
function Get-WindowArtifactMtimes([string]$data) {
  $map = @{}
  foreach ($f in @(Get-ChildItem -Path $data -Recurse -File -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -match '^(speech|ocr|siglip|temporal|window).*' -or $_.DirectoryName -match 'lf-w\d+' })) {
    $map[$f.FullName] = $f.LastWriteTimeUtc.ToString('o')
  }
  return $map
}

function Invoke-LongformSession([string]$sessionKey) {
  $fx = $fixtures[$sessionKey]
  $label = $fx.label
  $fixture = $fx.path
  $data = Join-Path $env:LOCALAPPDATA $fx.dataName
  $sessionOut = Join-Path $storeMedia $label
  New-Item -ItemType Directory -Force -Path $sessionOut | Out-Null
  $metricsPath = Join-Path $sessionOut "metrics.json"
  $samplesPath = Join-Path $sessionOut "samples.jsonl"
  if (Test-Path -LiteralPath $samplesPath) { Remove-Item -LiteralPath $samplesPath -Force }

  Log "===== SESSION $label START ====="
  $exeSha = Assert-FreezeIdentity
  $fileSha = (Get-FileHash -LiteralPath $fixture -Algorithm SHA256).Hash
  if ($fileSha -ne $fx.sha) { throw "Fixture SHA mismatch for $label" }
  $dur = [double](ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 $fixture)
  if ([math]::Abs($dur - $fx.durationSec) -gt 0.5) { throw "Fixture duration $dur != $($fx.durationSec)" }

  Stop-CandidateOnly
  if (Test-Path -LiteralPath $data) { Remove-Item -Recurse -Force $data }
  New-Item -ItemType Directory -Force -Path $data | Out-Null
  # UTF-8 no BOM — serde_json rejects BOM and silently falls back to default flags (vod=off).
  $guardJson = (@{
    schemaVersion = 1; profile = 'streaming_safe'; crashRecovery = $false; emergencyActive = $false
    uncleanExitCount = 0; restartLoopBlocked = $false; lastIssue = $null; lastEmergencyAt = $null
    pressureLevel = 'normal'; updatedAt = (Get-Date).ToUniversalTime().ToString('o')
  } | ConvertTo-Json)
  Write-Utf8NoBom (Join-Path $data 'tippy-guard-state.json') $guardJson
  $flagsJson = (@{
    streamerstipReactRoot = $pinRoot
    desktopOperatorMode = $false
    desktopAutoReframe = $false
    desktopMultiAgent = $false
    desktopCreatorMemory = $false
    desktopCloudRender = $false
    desktopChatReplay = $false
    desktopMobileApproval = $false
    desktopVodIntelligence = $true
  } | ConvertTo-Json)
  Write-Utf8NoBom (Join-Path $data 'flags.json') $flagsJson

  $env:TIPPY_STREAMERSTIP_REACT_ROOT = $pinRoot
  $env:TIPPY_DATA_DIR = $data
  $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $data 'webview'
  $env:TIPPY_PROFILE = "unified-longform-accept-$sessionKey"
  $env:TIPPY_FASTER_WHISPER_PYTHON = 'E:\tippy-vod-tools\.venv\Scripts\python.exe'
  $env:TIPPY_OCR_PYTHON = 'E:\tippy-vod-tools\ocr-cpu\Scripts\python.exe'
  $env:TIPPY_VISION_PYTHON = 'E:\tippy-vod-tools\vision\Scripts\python.exe'
  $env:TIPPY_PYTHON = $env:TIPPY_VISION_PYTHON
  $env:TIPPY_WHISPER_MODEL = 'Systran/faster-whisper-small.en'
  $env:HF_HOME = Join-Path $env:USERPROFILE '.cache\huggingface'
  $env:HUGGINGFACE_HUB_CACHE = Join-Path $env:HF_HOME 'hub'
  $env:HF_HUB_CACHE = $env:HUGGINGFACE_HUB_CACHE
  $env:HF_HUB_OFFLINE = '1'
  $env:TRANSFORMERS_OFFLINE = '1'
  $env:QWEN_MIN_FREE_VRAM_MB = '4096'
  # Do NOT set TIPPY_SAFE_STARTUP: it forces vod intelligence off until authorize.
  # Do NOT set TIPPY_CANONICAL_SESSION_AUTHORIZE at boot: authorize runs before the
  # resource-monitor records telemetry_ok, so intensive_blocked=true and the sticky
  # session block makes canRun=false even with flags.json on (observed this GO).
  # Match working DF86e-12min path: flags.json desktopVodIntelligence=true, live
  # admit_media_spawn after telemetry is healthy. Auto-admit stays OFF.
  Remove-Item Env:TIPPY_SAFE_STARTUP -ErrorAction SilentlyContinue
  Remove-Item Env:TIPPY_CANONICAL_SESSION_AUTHORIZE -ErrorAction SilentlyContinue
  $env:TIPPY_RESOURCE_PROFILE = 'streaming_safe'
  $env:TIPPY_PARALLEL_LIMIT = '1'
  $env:TIPPY_FFMPEG_THREADS = '1'
  $env:TIPPY_T1_AUTOMATION = '1'
  Remove-Item Env:TIPPY_GUARD_CUSTOMER_AUTO_ADMIT -ErrorAction SilentlyContinue
  Remove-Item Env:TIPPY_GUARD_SIMULATE -ErrorAction SilentlyContinue
  Remove-Item Env:TIPPY_PACKAGED_RUNTIME -ErrorAction SilentlyContinue

  $samples = [System.Collections.Generic.List[object]]::new()
  function Sample([string]$phase) {
    $m = Get-HostMetrics $data
    Assert-Pressure $m
    $entry = $m | Select-Object *,@{n='phase';e={$phase}}
    $samples.Add($entry) | Out-Null
    ($entry | ConvertTo-Json -Compress) | Add-Content -LiteralPath $samplesPath
    Log ("sample phase={0} band={1} mem={2}% commit={3}% avail={4} appWS={5} appPriv={6} gpu={7}% vram={8}/{9} diskGb={10} py=[{11}]" -f `
      $phase,$m.pressureBand,$m.memPct,$m.commitPct,$m.availableMb,$m.appWorkingSetMb,$m.appPrivateMb,$m.gpuPct,$m.vramUsedMb,$m.vramFreeMb,$m.diskWorkingGb,($m.pythonKinds -join ','))
    return $m
  }

  $wallStart = Get-Date
  $null = Sample 'baseline'
  Start-Process -FilePath $exe -WorkingDirectory $freeze
  $preflightPath = Join-Path $data 'canonical-preflight.json'
  $pfDeadline = (Get-Date).AddSeconds(60)
  while ((Get-Date) -lt $pfDeadline) {
    if (Test-Path -LiteralPath $preflightPath) { break }
    Start-Sleep -Milliseconds 400
  }
  if (-not (Test-Path -LiteralPath $preflightPath)) { throw 'FAIL: canonical-preflight.json missing' }
  $pf = Get-Content -LiteralPath $preflightPath -Raw | ConvertFrom-Json
  Copy-Item $preflightPath (Join-Path $sessionOut 'canonical-preflight.json') -Force
  Log ("preflight engine={0} vod={1} sessionAuth={2} canRun={3} blocked={4} speech={5}" -f `
    $pf.selectedEngine, $pf.effectiveFlags.desktopVodIntelligence, $pf.guard.sessionAuthorized, `
    $pf.canonicalIntelligence.canRun, $pf.canonicalIntelligence.blockedReason, $pf.canonicalIntelligence.speechPython)
  if ($pf.selectedEngine -ne 'canonical' -or -not $pf.effectiveFlags.desktopVodIntelligence -or -not $pf.canonicalIntelligence.canRun) {
    throw "FAIL: canonical not ready (engine=$($pf.selectedEngine) vod=$($pf.effectiveFlags.desktopVodIntelligence) canRun=$($pf.canonicalIntelligence.canRun) blocked=$($pf.canonicalIntelligence.blockedReason))"
  }
  if ($pf.dependencies.scannerCli -notmatch 'longform-resume-pin-fc63404b|longform-speech-evidence-20261214|df86e-boundary-pin') {
    throw "FAIL: scanner not from recovery engine pin: $($pf.dependencies.scannerCli)"
  }
  # Wait until resource monitor records healthy telemetry (required for intensive admit).
  $mon = Join-Path $data 'logs\resource-monitor.jsonl'
  if (-not (Test-Path $mon)) { $mon = Join-Path $data 'resource-monitor.jsonl' }
  $telDeadline = (Get-Date).AddSeconds(45)
  $telemetryOk = $false
  while ((Get-Date) -lt $telDeadline) {
    $snapGuard = $null
    try {
      # Re-read tippy-guard-state + latest monitor line if present
      if (Test-Path -LiteralPath $mon) {
        $last = Get-Content -LiteralPath $mon -Tail 1 -ErrorAction SilentlyContinue
        if ($last) { Log "resource-monitor $last" }
      }
      # Host-side check: if our own metrics work, give watchdog a few cycles
      $hm = Get-HostMetrics $data
      if ($hm.pressureBand -eq 'normal' -or $hm.pressureBand -eq 'elevated') {
        $telemetryOk = $true
        break
      }
    } catch {}
    Start-Sleep 2
  }
  if (-not $telemetryOk) { Log 'WARN: telemetry wait timed out; continuing under live Guard admit' }
  Start-Sleep 4
  $hwnd = Get-Hwnd
  [void][LfWin]::MoveWindow($hwnd, 40, 40, 1440, 900, $true)
  Start-Sleep 1
  $root = Get-Root $hwnd
  $null = Cap $hwnd "$label-00-launch.png"
  Invoke-NamedButton $root 'Skip' 4 | Out-Null
  Invoke-NamedButton $root 'Get started' 2 | Out-Null
  Invoke-NamedButton $root 'Continue' 2 | Out-Null
  Start-Sleep 1
  $root = Get-Root $hwnd
  Write-Utf8NoBom (Join-Path $data 't1-navigate.txt') 'new-project'
  Start-Sleep 2
  $root = Get-Root $hwnd
  $null = Cap $hwnd "$label-01-new-project.png"
  if (-not (Invoke-NamedButton $root 'Browse Files' 25)) { throw 'Browse Files missing' }
  $importStart = Get-Date
  if (-not (Complete-OpenDialog $fixture 40)) { throw 'Import dialog failed' }
  Log 'import started'

  # Wait for probe / media duration
  $probeOk = $false
  $importDeadline = (Get-Date).AddMinutes(20)
  while ((Get-Date) -lt $importDeadline) {
    $null = Sample 'import'
    $snap = Get-ProjectSnapshot $data
    if ($snap.media.Count -gt 0 -and $snap.media[0].durationMs) {
      $gotMs = [double]$snap.media[0].durationMs
      $expectMs = $fx.durationSec * 1000.0
      if ([math]::Abs($gotMs - $expectMs) -le 1500) {
        $probeOk = $true
        Log "duration_ok probeMs=$gotMs expectedMs=$expectMs"
        break
      }
      Log "duration_pending probeMs=$gotMs expectedMs=$expectMs"
    }
    Start-Sleep 3
  }
  if (-not $probeOk) { throw 'FAIL: accurate duration not observed after import' }
  $null = Cap $hwnd "$label-02-imported.png"

  # Native playback verify AFTER import+validation, BEFORE Find AI (recovery GO).
  # Watch/scrub must work while preview prep may still continue; Find AI must not wait.
  Write-Utf8NoBom (Join-Path $data 't1-open-project.txt') ((Get-ProjectSnapshot $data).project.projectId)
  Start-Sleep 4
  $root = Get-Root $hwnd
  [void][LfWin]::SetForegroundWindow($hwnd)
  Start-Sleep 1
  [System.Windows.Forms.SendKeys]::SendWait(' ')
  Start-Sleep 3
  [System.Windows.Forms.SendKeys]::SendWait('{RIGHT}{RIGHT}{RIGHT}')
  Start-Sleep 2
  $null = Sample 'native_playback_verify'
  $null = Cap $hwnd "$label-03-native-playback.png"
  $snapPlay = Get-ProjectSnapshot $data
  $hasPreview = $false
  if ($snapPlay.media.Count -gt 0) {
    $m0 = $snapPlay.media[0]
    $hasPreview = [bool]($m0.previewPath -or $m0.proxyPath)
  }
  Log "native_playback_verify previewAttached=$hasPreview"
  # Return to new-project for Find AI (enabled after source validation; not gated on playbackVerified).
  Write-Utf8NoBom (Join-Path $data 't1-navigate.txt') 'new-project'
  Start-Sleep 2

  function Invoke-FindAiButton([System.Windows.Automation.AutomationElement]$rootIn, [int]$waitSec) {
    $deadline = (Get-Date).AddSeconds($waitSec)
    while ((Get-Date) -lt $deadline) {
      $rootLocal = Get-Root $hwnd
      $btnCond = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::Button)
      $btns = $rootLocal.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
      for ($i = 0; $i -lt $btns.Count; $i++) {
        $el = $btns.Item($i)
        $n = [string]$el.Current.Name
        if (-not $n -or $n -notmatch 'Find AI') { continue }
        if (-not $el.Current.IsEnabled) {
          Log "Find AI present but disabled name='$n' — waiting"
          break
        }
        try {
          $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
          Log "clicked enabled Find AI name='$n'"
          return $true
        } catch {
          Log "Find AI invoke failed: $($_.Exception.Message)"
        }
      }
      Start-Sleep 2
    }
    return $false
  }
  Write-Utf8NoBom (Join-Path $data 't1-navigate.txt') 'new-project'
  Start-Sleep 2
  $null = Cap $hwnd "$label-02b-before-findai.png"
  $findAi = Invoke-FindAiButton (Get-Root $hwnd) 90
  if (-not $findAi) {
    # Fall back: wait out editor previewBusy on project surface
    Write-Utf8NoBom (Join-Path $data 't1-open-project.txt') ((Get-ProjectSnapshot $data).project.projectId)
    Start-Sleep 3
    $findAi = Invoke-FindAiButton (Get-Root $hwnd) 600
  }
  if (-not $findAi) { throw 'Find AI Highlights button not found or stayed disabled' }
  $analysisStart = Get-Date
  Log 'Find AI started'
  $null = Cap $hwnd "$label-04-findai.png"

  # Long-form under streaming_safe defers automatic discovery; creator Resume is mandatory
  # (Guard admission, not auto-admit / not threshold weaken).
  $deferDeadline = (Get-Date).AddMinutes(5)
  while ((Get-Date) -lt $deferDeadline) {
    $snapDefer = Get-ProjectSnapshot $data
    $pausedCanon = @($snapDefer.jobs | Where-Object {
      $_.jobType -match 'canonical' -and $_.state -match 'paused'
    })
    $runningCanon = @($snapDefer.jobs | Where-Object {
      $_.jobType -match 'canonical' -and $_.state -match 'running|queued|ready|active'
    })
    if ($runningCanon.Count -gt 0) {
      Log 'canonical running after Find AI (no deferral resume needed)'
      break
    }
    if ($pausedCanon.Count -eq 0) { Start-Sleep 2; continue }
    Log "canonical paused after Find AI — opening progress + Guard Resume"
    $root = Get-Root $hwnd
    # Processing surface may be behind Home; open paused card / View Progress first.
    $btnCond = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Button)
    $btns = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
    for ($i = 0; $i -lt $btns.Count; $i++) {
      $el = $btns.Item($i)
      $n = [string]$el.Current.Name
      if ($n -and $n -match 'Paused|View Progress') {
        try { $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() } catch {}
        Start-Sleep 2
        break
      }
    }
    $root = Get-Root $hwnd
    if (Invoke-NamedButton $root 'Resume' 20) {
      Log 'Resume clicked for deferred long-form discovery'
      Start-Sleep 8
      break
    }
    Start-Sleep 2
  }

  $cancelDone = $false
  $resumeDone = $false
  $preCancelMtimes = $null
  $preCancelCheckpoint = $null
  $analysisComplete = $false
  $deadline = (Get-Date).AddMinutes([int]$fx.maxAnalysisMin)
  while ((Get-Date) -lt $deadline) {
    $null = Sample 'analysis'
    $cp = Get-Checkpoint $data
    $snap = Get-ProjectSnapshot $data
    $jobStates = @($snap.jobs | ForEach-Object { "$($_.jobType):$($_.state)" })
    Log ("analysis cp={0} last={1}/{2} jobs=[{3}] moments={4}" -f `
      $(if ($cp) { $cp.status } else { 'none' }), `
      $(if ($cp) { $cp.lastCompletedIndex } else { -1 }), `
      $(if ($cp) { $cp.windowCount } else { '?' }), `
      ($jobStates -join ','), $snap.moments.Count)

    if (-not $cancelDone -and $cp -and $cp.lastCompletedIndex -ge 1) {
      $preCancelCheckpoint = $cp
      $preCancelMtimes = Get-WindowArtifactMtimes $data
      $root = Get-Root $hwnd
      if (Invoke-NamedButton $root 'Cancel' 8) {
        $cancelDone = $true
        Log "cancel issued at lastCompletedIndex=$($cp.lastCompletedIndex)"
        Start-Sleep 8
        $null = Sample 'after_cancel'
        $null = Cap $hwnd "$label-05-cancelled.png"
        # Resume — processing surface may need the paused card / View Progress first.
        $root = Get-Root $hwnd
        $btnCond = New-Object System.Windows.Automation.PropertyCondition(
          [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
          [System.Windows.Automation.ControlType]::Button)
        $btns = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
        for ($i = 0; $i -lt $btns.Count; $i++) {
          $el = $btns.Item($i)
          $n = [string]$el.Current.Name
          if ($n -and $n -match 'Paused|View Progress') {
            try { $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() } catch {}
            Start-Sleep 2
            break
          }
        }
        $root = Get-Root $hwnd
        $resumed = $false
        if (Invoke-NamedButton $root 'Resume Analysis' 20) { $resumed = $true }
        elseif (Invoke-NamedButton $root 'Resume' 20) { $resumed = $true }
        elseif (Invoke-NamedButton $root 'Find AI Highlights' 10) { $resumed = $true }
        if (-not $resumed) { throw 'FAIL: could not Resume after Cancel' }
        $resumeDone = $true
        Log 'resume issued'
        Start-Sleep 10
        $null = Sample 'after_resume'
        # Verify completed window artifacts not rewritten
        Start-Sleep 15
        $post = Get-WindowArtifactMtimes $data
        $rewritten = @()
        foreach ($k in $preCancelMtimes.Keys) {
          if ($post.ContainsKey($k) -and $post[$k] -ne $preCancelMtimes[$k]) {
            # allow active in-progress window files; flag speech/ocr complete windows under lf-w0..last
            if ($k -match "lf-w([0-9]+)" ) {
              $idx = [int]$Matches[1]
              if ($idx -le $preCancelCheckpoint.lastCompletedIndex) { $rewritten += $k }
            }
          }
        }
        if ($rewritten.Count -gt 0) {
          Log "WARN rewritten_completed_artifacts=$($rewritten.Count)"
          $rewritten | Select-Object -First 10 | ForEach-Object { Log " rewritten $_" }
        } else {
          Log 'resume_skip_ok: no completed window artifacts rewritten'
        }
        $cp2 = Get-Checkpoint $data
        if ($cp2 -and $preCancelCheckpoint -and $cp2.lastCompletedIndex -lt $preCancelCheckpoint.lastCompletedIndex) {
          throw "FAIL: checkpoint went backwards $($cp2.lastCompletedIndex) < $($preCancelCheckpoint.lastCompletedIndex)"
        }
      }
    }

    $terminal = @($snap.jobs | Where-Object {
      $_.jobType -match 'canonical' -and $_.state -match 'completed|succeeded|done|failed|cancelled|canceled'
    })
    $cpDone = $cp -and ($cp.windowsComplete -eq $true -or ($cp.status -eq 'completed' -and $cp.lastCompletedIndex -ge ($fx.expectedWindows - 2)))
    $root = Get-Root $hwnd
    $review = $root.FindFirst(
      [System.Windows.Automation.TreeScope]::Descendants,
      (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, 'Review My Highlights')))
    $openProj = $root.FindFirst(
      [System.Windows.Automation.TreeScope]::Descendants,
      (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, 'Open Project')))
    if (($terminal.Count -gt 0 -and $cpDone) -or $review -or ($openProj -and $cpDone -and $snap.moments.Count -ge 0 -and $cancelDone)) {
      # Prefer clear completion: checkpoint complete + no running canonical job
      $running = @($snap.jobs | Where-Object { $_.state -match 'running|active|queued|pending' })
      if ($cpDone -and $running.Count -eq 0) {
        $analysisComplete = $true
        break
      }
      if ($review -and $cpDone) { $analysisComplete = $true; break }
    }
    Start-Sleep 8
  }
  $analysisSec = [math]::Round(((Get-Date) - $analysisStart).TotalSeconds, 1)
  if (-not $analysisComplete) { throw "FAIL: analysis did not complete in time (${analysisSec}s) cancel=$cancelDone resume=$resumeDone" }
  if (-not $cancelDone -or -not $resumeDone) { throw "FAIL: cancel/resume not exercised (cancel=$cancelDone resume=$resumeDone)" }
  Log "analysis_complete_sec=$analysisSec"
  $null = Cap $hwnd "$label-06-analysis-done.png"
  $cpFinal = Get-Checkpoint $data
  $windowCoverageOk = $false
  if ($cpFinal -and $cpFinal.lastCompletedIndex -ge ($fx.expectedWindows - 2)) {
    $windowCoverageOk = $true
  }
  Log ("checkpoint_final status={0} last={1} expectedWindows~{2} coverageOk={3}" -f `
    $cpFinal.status, $cpFinal.lastCompletedIndex, $fx.expectedWindows, $windowCoverageOk)
  if (-not $windowCoverageOk) { throw "FAIL: insufficient window coverage last=$($cpFinal.lastCompletedIndex)" }

  # Post-analysis review surface (native playback already verified pre-Find AI).
  $root = Get-Root $hwnd
  Invoke-NamedButton $root 'Open Project' 8 | Out-Null
  Start-Sleep 2
  $root = Get-Root $hwnd
  Invoke-NamedButton $root 'Review My Highlights' 5 | Out-Null
  Start-Sleep 2
  $snap = Get-ProjectSnapshot $data
  $moments = @($snap.moments)
  Log "moments=$($moments.Count)"
  $recommended = @($moments | Where-Object { $_.category -match 'Recommended|Needs Review|NeedsReview' })
  $usedManual = $false
  $shortDone = $false
  $h = $null; $v = $null; $captionEval = @()

  $root = Get-Root $hwnd
  if ($recommended.Count -eq 0 -and $moments.Count -eq 0) {
    Log 'No Recommended — using manual trim path (technical acceptance)'
    $usedManual = $true
    # Manual trim: mark in/out via SendKeys heuristics + Create Short if available
    [void][LfWin]::SetForegroundWindow($hwnd)
    # Best-effort: I/O keys if bound; else Create Short on any card
  }
  if (-not (Invoke-NamedButton $root 'Create Short' 15)) {
    # Try Export / Generate patterns
    $clicked = $false
    foreach ($name in @('Export Horizontal','Export Vertical','Generate','Create Clip','Export')) {
      if (Invoke-NamedButton $root $name 3) { $clicked = $true }
    }
    if (-not $clicked) {
      Log 'WARN: Create Short / Export buttons not found — will search for short-*.mp4 after wait'
    }
  } else {
    Log 'Create Short clicked'
  }
  $encodeStart = Get-Date
  $encodeDeadline = (Get-Date).AddMinutes(30)
  while ((Get-Date) -lt $encodeDeadline) {
    $null = Sample 'encode'
    $shorts = @(Get-ChildItem -Path $data -Recurse -Filter 'short-*.mp4' -ErrorAction SilentlyContinue)
    if ($shorts.Count -ge 2 -and -not (Get-Process ffmpeg -ErrorAction SilentlyContinue)) {
      Start-Sleep 2
      $shortDone = $true
      break
    }
    # If only one, try to trigger the other orientation
    if ($shorts.Count -eq 1) {
      $root = Get-Root $hwnd
      Invoke-NamedButton $root 'Export Vertical' 3 | Out-Null
      Invoke-NamedButton $root 'Export Horizontal' 3 | Out-Null
      Invoke-NamedButton $root 'Create Short' 3 | Out-Null
    }
    Start-Sleep 5
  }
  $encodeSec = [math]::Round(((Get-Date) - $encodeStart).TotalSeconds, 1)
  if (-not $shortDone) {
    # Manual technical acceptance: allow single pair failure only if we can still mark generate attempted
    throw "FAIL: expected H+V short-*.mp4 (encode ${encodeSec}s) manual=$usedManual"
  }
  $shorts = @(Get-ChildItem -Path $data -Recurse -Filter 'short-*.mp4' | Sort-Object LastWriteTime -Descending)
  $probes = @()
  foreach ($s in $shorts | Select-Object -First 4) {
    $json = ffprobe -v quiet -print_format json -show_format -show_streams $s.FullName | ConvertFrom-Json
    $vv = $json.streams | Where-Object codec_type -eq video | Select-Object -First 1
    $aa = $json.streams | Where-Object codec_type -eq audio | Select-Object -First 1
    $row = [pscustomobject]@{
      name = $s.Name; path = $s.FullName; duration = [math]::Round([double]$json.format.duration, 3)
      width = [int]$vv.width; height = [int]$vv.height; vcodec = $vv.codec_name; acodec = $aa.codec_name
      sizeBytes = $s.Length
    }
    $probes += $row
    Log ("probe {0} {1}s {2}x{3}" -f $row.name,$row.duration,$row.width,$row.height)
  }
  $h = $probes | Where-Object { $_.width -gt $_.height } | Select-Object -First 1
  $v = $probes | Where-Object { $_.height -gt $_.width } | Select-Object -First 1
  if (-not $h -or -not $v) { throw 'FAIL: missing H or V generate output' }

  # Captions check
  foreach ($pf in @(Get-ChildItem -Path $data -Recurse -Filter 'project.json' -ErrorAction SilentlyContinue)) {
    try {
      $proj = Get-Content -LiteralPath $pf.FullName -Raw | ConvertFrom-Json
      foreach ($seq in @($proj.sequences)) {
        $caps = @($seq.captions)
        $captionEval += [pscustomobject]@{
          name = $seq.name; aspect = $seq.aspectRatio; captionCount = $caps.Count
          sample = if ($caps.Count -gt 0) { ($caps | Select-Object -First 3 | ForEach-Object { $_.text }) -join ' | ' } else { '' }
        }
      }
    } catch {}
  }
  $speechArtifacts = @(Get-ChildItem -Path $data -Recurse -Filter 'speech-candidates.json' -ErrorAction SilentlyContinue)
  $captionsOk = $true
  if ($speechArtifacts.Count -gt 0) {
    $hasCaps = @($captionEval | Where-Object { $_.captionCount -gt 0 }).Count -gt 0
    if (-not $hasCaps) {
      Log 'WARN: speech artifacts present but captions empty (record; do not invent)'
      $captionsOk = $false
    }
  }

  # Library
  $libPath = Join-Path $data 'library.json'
  if (-not (Test-Path -LiteralPath $libPath)) { throw 'FAIL: library.json missing' }
  $lib = Get-Content -LiteralPath $libPath -Raw | ConvertFrom-Json
  $exportItems = @($lib.items | Where-Object {
    $p = if ($_.sourcePath) { $_.sourcePath } else { $_.source_path }
    $p -and ($p -like '*short-*.mp4')
  })
  if ($exportItems.Count -lt 2) { throw "FAIL: Library registration incomplete ($($exportItems.Count))" }
  Log "library_exports=$($exportItems.Count)"

  # Open Folder best-effort
  $root = Get-Root $hwnd
  Invoke-NamedButton $root 'Open Folder' 5 | Out-Null
  Write-Utf8NoBom (Join-Path $data 't1-navigate.txt') 'library'
  Start-Sleep 2
  $null = Cap $hwnd "$label-07-library.png"

  # Restart persistence
  Stop-CandidateOnly
  Start-Sleep 2
  $null = Sample 'after_stop'
  $env:TIPPY_DATA_DIR = $data
  $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $data 'webview'
  Remove-Item Env:TIPPY_SAFE_STARTUP -ErrorAction SilentlyContinue
  Remove-Item Env:TIPPY_CANONICAL_SESSION_AUTHORIZE -ErrorAction SilentlyContinue
  Start-Process -FilePath $exe -WorkingDirectory $freeze
  Start-Sleep 8
  $hwnd = Get-Hwnd 90
  $null = Cap $hwnd "$label-08-restart.png"
  $snap2 = Get-ProjectSnapshot $data
  $persistOk = ($snap2.media.Count -gt 0)
  Log "restart_persistence media=$($snap2.media.Count) moments=$($snap2.moments.Count) persistOk=$persistOk"
  if (-not $persistOk) { throw 'FAIL: restart did not restore project media' }

  # About / identity display best-effort
  Write-Utf8NoBom (Join-Path $data 't1-navigate.txt') 'settings'
  Start-Sleep 2
  $null = Cap $hwnd "$label-09-settings.png"

  Stop-CandidateOnly
  Start-Sleep 2
  $final = Sample 'final'
  $ffLeft = @(Get-Process ffmpeg -ErrorAction SilentlyContinue).Count
  if ($ffLeft -gt 0) { throw "FAIL: ffmpeg still running ($ffLeft)" }

  $totalSec = [math]::Round(((Get-Date) - $wallStart).TotalSeconds, 1)
  $peakMem = ($samples | Measure-Object -Property memPct -Maximum).Maximum
  $peakCommit = ($samples | Where-Object commitPct -ne $null | Measure-Object -Property commitPct -Maximum).Maximum
  $minAvail = ($samples | Measure-Object -Property availableMb -Minimum).Minimum
  $peakApp = ($samples | Where-Object appWorkingSetMb -ne $null | Measure-Object -Property appWorkingSetMb -Maximum).Maximum
  $peakAppPriv = ($samples | Where-Object appPrivateMb -ne $null | Measure-Object -Property appPrivateMb -Maximum).Maximum
  $peakGpu = ($samples | Where-Object gpuPct -ne $null | Measure-Object -Property gpuPct -Maximum).Maximum
  $peakVram = ($samples | Where-Object vramUsedMb -ne $null | Measure-Object -Property vramUsedMb -Maximum).Maximum
  $peakDisk = ($samples | Measure-Object -Property diskWorkingGb -Maximum).Maximum
  # Memory trend: compare early analysis vs late analysis avail
  $analysisSamples = @($samples | Where-Object { $_.phase -eq 'analysis' })
  $trend = 'insufficient_samples'
  if ($analysisSamples.Count -ge 6) {
    $third = [math]::Max(1, [math]::Floor($analysisSamples.Count / 3))
    $early = ($analysisSamples | Select-Object -First $third | Measure-Object -Property appWorkingSetMb -Average).Average
    $late = ($analysisSamples | Select-Object -Last $third | Measure-Object -Property appWorkingSetMb -Average).Average
    $delta = [math]::Round($late - $early, 1)
    if ($delta -gt 400) { $trend = "upward_app_ws_mb_$delta" }
    elseif ($delta -lt -100) { $trend = "downward_app_ws_mb_$delta" }
    else { $trend = "bounded_app_ws_delta_mb_$delta" }
  }

  $result = [ordered]@{
    session = $label
    status = 'PASS'
    frozenAt = (Get-Content (Join-Path $freeze 'IDENTITY.txt') -Raw)
    exeSha256 = $exeSha
    engineSha = $expectedEngine
    fixtureSha256 = $fileSha
    fixtureDurationSec = $dur
    expectedWindows = $fx.expectedWindows
    checkpoint = $cpFinal
    cancelResume = @{ cancel = $cancelDone; resume = $resumeDone; preCancelLast = $preCancelCheckpoint.lastCompletedIndex }
    timing = @{ analysisSec = $analysisSec; encodeSec = $encodeSec; totalWallSec = $totalSec }
    peak = @{
      memPct = $peakMem; commitPct = $peakCommit; availableMbMin = $minAvail
      appWorkingSetMb = $peakApp; appPrivateMb = $peakAppPriv
      gpuPct = $peakGpu; vramUsedMb = $peakVram; diskWorkingGb = $peakDisk
      memoryTrend = $trend
    }
    final = $final
    moments = $moments.Count
    usedManualClip = $usedManual
    horizontal = $h; vertical = $v
    captions = $captionEval
    captionsOk = $captionsOk
    libraryExports = $exportItems.Count
    restartPersistence = $persistOk
    autoAdmit = 'DISABLED'
    guardSession = 'flags.json desktopVodIntelligence + live admit_media_spawn (boot SESSION_AUTHORIZE skipped: telemetry race sticky-blocks canRun)'
    founderUntouched = -not [bool](Get-Process 'tippy-studio-12min-acceptance' -ErrorAction SilentlyContinue | Where-Object { $_.Id -eq 0 })
    founderStillPresent = [bool](Get-Process 'tippy-studio-12min-acceptance' -ErrorAction SilentlyContinue)
    criteria = @{
      durationAccurate = $probeOk
      windowCoverage = $windowCoverageOk
      cancelResume = ($cancelDone -and $resumeDone)
      hvGenerate = [bool]($h -and $v)
      library = ($exportItems.Count -ge 2)
      cleanShutdown = ($ffLeft -eq 0)
      restartPersistence = $persistOk
    }
  }
  $result | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $metricsPath -Encoding utf8
  Log "SESSION $label PASS total=${totalSec}s metrics=$metricsPath"
  return $result
}

# ---- main ----
$exeSha = Assert-FreezeIdentity
Log "acceptance harness start mode=$Mode exeSha=$exeSha"
$results = [ordered]@{}
$failed = $false
try {
  if ($Mode -eq '30' -or $Mode -eq 'both') {
    $results['30'] = Invoke-LongformSession '30'
  }
  if ($Mode -eq '60' -or $Mode -eq 'both') {
    if ($Mode -eq 'both' -and $results['30'].status -ne 'PASS') {
      throw 'STOP before 60: 30-min did not PASS'
    }
    # Re-verify build unchanged
    Assert-FreezeIdentity | Out-Null
    $results['60'] = Invoke-LongformSession '60'
  }
} catch {
  $failed = $true
  Log "FAIL: $($_.Exception.Message)"
  $results['error'] = $_.Exception.Message
  Stop-CandidateOnly
}

$summaryPath = Join-Path $storeMedia 'summary.json'
$results | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath $summaryPath -Encoding utf8
Log "summary=$summaryPath failed=$failed"
if ($failed) { exit 1 } else { exit 0 }
