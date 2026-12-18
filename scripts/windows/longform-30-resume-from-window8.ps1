# Checkpoint recovery: resume preserved Recovery 30min job from window 8 (lastCompletedIndex=7).
# No re-import. No auto-retry of analysis. Auto-admit OFF. Frozen 8D8172EF only.
# Does not touch founder 5E656414 / tippy28 / vertical pins.
$ErrorActionPreference = 'Stop'
$desktop = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$freeze = Join-Path $desktop 'src-tauri\target-unified-longform-recovery-cc9c\frozen-candidate'
$exe = Join-Path $freeze 'tippy-studio-longform-candidate.exe'
$pinRoot = 'E:\streamerstipReact-longform-resume-pin-fc63404b'
$expectedExeSha = '8D8172EF12B1C06440888C428969F9B9DFF2095085C21F55CAB52F31D5B72FE1'
$expectedEngine = 'fc63404b02ef572bdd672b74f0adc5ea71c2006d'
$expectedJobId = 'job_166a0f44fadb4e83b6ba6a4846e8d585'
$procName = 'tippy-studio-longform-candidate'
$expectedLastCompleted = 7
$expectedWindows = 42
$projectId = 'proj_b24b8e5874554de6bbe30e20bb08da3b'
$data = Join-Path $env:LOCALAPPDATA 'Tippy Studio Unified Longform Recovery 30min'
$storeMedia = 'C:\Users\Gaming\AppData\Local\Cursor\AgentStores\cursor_agent_stores\bc-a66b173d-b85b-4d96-bac0-47d1fc41d1b3\files\media\longform-playback-recovery-acceptance'
$storeInternal = 'C:\Users\Gaming\AppData\Local\Cursor\AgentStores\cursor_agent_stores\bc-a66b173d-b85b-4d96-bac0-47d1fc41d1b3\files\internal'
New-Item -ItemType Directory -Force -Path $storeMedia | Out-Null

function Log([string]$msg) {
  $line = "$(Get-Date -Format o) $msg"
  $logFile = Join-Path $storeMedia 'resume-window8-run.log'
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
        $_.Path -like '*streamerstipReact-longform-resume-pin-fc63404b*'
      )
    } | Stop-Process -Force -ErrorAction SilentlyContinue
}
function Assert-FreezeIdentity {
  if (-not (Test-Path -LiteralPath $exe)) { throw "Frozen exe missing: $exe" }
  $sha = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash
  if ($sha -ne $expectedExeSha) { throw "Exe SHA drift: $sha expected $expectedExeSha" }
  $engine = (git -C $pinRoot rev-parse HEAD).Trim()
  if ($engine -ne $expectedEngine) { throw "Engine pin drift: $engine expected $expectedEngine" }
  Log "freeze_ok exeSha=$sha engine=$engine"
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
  $commitPct = $null
  try { $commitPct = [math]::Round((Get-Counter '\Memory\% Committed Bytes In Use' -ErrorAction Stop).CounterSamples[0].CookedValue, 1) } catch {}
  $cpu = $null
  try { $cpu = [math]::Round((Get-Counter '\Processor(_Total)\% Processor Time').CounterSamples[0].CookedValue, 1) } catch {}
  $proc = Get-Process $procName -ErrorAction SilentlyContinue | Select-Object -First 1
  $appMb = if ($proc) { [math]::Round($proc.WorkingSet64 / 1MB, 1) } else { $null }
  $ff = @(Get-Process ffmpeg -ErrorAction SilentlyContinue).Count
  $py = @(Get-PythonWorkers)
  $gpu = Get-GpuSample
  $band = 'normal'
  if ($memPct -ge 92 -or ($commitPct -and $commitPct -ge 94) -or $availMb -lt 1536) { $band = 'critical' }
  elseif ($memPct -ge 88 -or ($commitPct -and $commitPct -ge 90) -or $availMb -lt 2560) { $band = 'high' }
  elseif ($memPct -ge 80 -or ($commitPct -and $commitPct -ge 85) -or $availMb -lt 4096) { $band = 'elevated' }
  [pscustomobject]@{
    memPct = $memPct; commitPct = $commitPct; cpuPct = $cpu
    appWorkingSetMb = $appMb; ffmpegCount = $ff; pythonCount = $py.Count
    pythonKinds = @($py | ForEach-Object { $_.kind } | Sort-Object -Unique)
    availableMb = [math]::Round($availMb, 0); pressureBand = $band
    gpuPct = if ($gpu) { $gpu.gpuPct } else { $null }
    vramUsedMb = if ($gpu) { $gpu.vramUsedMb } else { $null }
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
public class LfResumeWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
function Get-Hwnd([int]$seconds = 60) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    $script:hwnd = [IntPtr]::Zero
    [LfResumeWin]::EnumWindows({
      param($h,$l)
      if (-not [LfResumeWin]::IsWindowVisible($h)) { return $true }
      $sb = New-Object System.Text.StringBuilder 512
      [void][LfResumeWin]::GetWindowText($h, $sb, $sb.Capacity)
      if ($sb.ToString() -eq 'Tippy Studio') { $script:hwnd = $h; return $false }
      return $true
    }, [IntPtr]::Zero) | Out-Null
    if ($script:hwnd -ne [IntPtr]::Zero) { return $script:hwnd }
    Start-Sleep -Milliseconds 400
  }
  throw 'Tippy Studio window missing'
}
function Cap([IntPtr]$hwnd, [string]$name) {
  [void][LfResumeWin]::ShowWindow($hwnd, 9); [void][LfResumeWin]::SetForegroundWindow($hwnd); Start-Sleep -Milliseconds 400
  $r = New-Object LfResumeWin+RECT; [void][LfResumeWin]::GetWindowRect($hwnd, [ref]$r)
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
function Invoke-ButtonMatch([System.Windows.Automation.AutomationElement]$root, [string]$pattern, [int]$waitSec = 12) {
  $deadline = (Get-Date).AddSeconds($waitSec)
  $btnCond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Button)
  while ((Get-Date) -lt $deadline) {
    $btns = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
    for ($i = 0; $i -lt $btns.Count; $i++) {
      $el = $btns.Item($i)
      $n = [string]$el.Current.Name
      if ($n -and $n -match $pattern) {
        try {
          $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
          Log "clicked match '$n' (~$pattern)"
          return $true
        } catch {}
      }
    }
    Start-Sleep -Milliseconds 400
  }
  return $false
}
function Get-Checkpoint([string]$dataDir) {
  $best = $null
  foreach ($f in @(Get-ChildItem -Path $dataDir -Recurse -Filter 'longform-checkpoint.json' -ErrorAction SilentlyContinue)) {
    try {
      $j = Get-Content -LiteralPath $f.FullName -Raw | ConvertFrom-Json
      if ($null -eq $j.lastCompletedIndex -and -not $j.status) { continue }
      $candidate = [pscustomobject]@{
        path = $f.FullName
        status = $j.status
        lastCompletedIndex = $j.lastCompletedIndex
        windowCount = if ($j.completed) { @($j.completed).Count } else { 0 }
        updatedAt = $j.updatedAt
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
function Get-ProjectSnapshot([string]$dataDir) {
  $jobs = @(); $moments = @(); $media = @(); $proj = $null
  foreach ($pf in @(Get-ChildItem -Path $dataDir -Recurse -Filter 'project.json' -ErrorAction SilentlyContinue)) {
    try {
      $proj = Get-Content -LiteralPath $pf.FullName -Raw | ConvertFrom-Json
      foreach ($job in @($proj.jobs)) {
        $jobs += [pscustomobject]@{
          jobId = if ($job.jobId) { $job.jobId } else { $job.job_id }
          jobType = if ($job.type) { $job.type } elseif ($job.job_type) { $job.job_type } else { $job.jobType }
          state = $job.state; progress = $job.progress; message = $job.message
        }
      }
      foreach ($m in @($proj.moments)) { $moments += $m }
      foreach ($m in @($proj.media)) { $media += $m }
      break
    } catch {}
  }
  return [pscustomobject]@{ jobs = $jobs; moments = $moments; media = $media; project = $proj }
}
function Get-WindowArtifactMtimes([string]$dataDir) {
  $map = @{}
  Get-ChildItem -Path $dataDir -Recurse -File -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match 'lf-w\d+|speech-candidates|ocr-candidates|window-' } |
    ForEach-Object {
      $rel = $_.FullName.Substring($dataDir.Length).TrimStart('\')
      $map[$rel] = $_.LastWriteTimeUtc.Ticks
    }
  return $map
}
function Get-PreservedWindowHashes([string]$dataDir) {
  $cache = Join-Path $dataDir 'projects\proj_b24b8e5874554de6bbe30e20bb08da3b\derived\media_2314a3efb2f6498292b7df8a693012d0\scanner-work\jobs\01239f271d25802a8750a2472ba80300599ad48b315ffaf1fe94b229d143a12e\analysis-cache\3d95dc98bb215d0db1c0f4d4bd5a157deb34ea7d5f1371783dff126d71290afa'
  $map = @{}
  0..7 | ForEach-Object {
    $path = Join-Path $cache ("window-{0}.json" -f $_)
    if (-not (Test-Path -LiteralPath $path)) { throw "FAIL: preserved window-$_ missing" }
    $map[$_] = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
  }
  if (Test-Path -LiteralPath (Join-Path $cache 'window-8.json')) {
    throw 'FAIL: window-8 already exists before resume'
  }
  return $map
}
function Assert-PreservedWindowsUntouched([hashtable]$before, [string]$dataDir) {
  $after = Get-PreservedWindowHashesAllowWindow8 $dataDir
  foreach ($idx in 0..7) {
    if ($after[$idx] -ne $before[$idx]) {
      throw "FAIL: window-$idx was reprocessed ($($before[$idx]) -> $($after[$idx]))"
    }
  }
}
function Get-PreservedWindowHashesAllowWindow8([string]$dataDir) {
  $cache = Join-Path $dataDir 'projects\proj_b24b8e5874554de6bbe30e20bb08da3b\derived\media_2314a3efb2f6498292b7df8a693012d0\scanner-work\jobs\01239f271d25802a8750a2472ba80300599ad48b315ffaf1fe94b229d143a12e\analysis-cache\3d95dc98bb215d0db1c0f4d4bd5a157deb34ea7d5f1371783dff126d71290afa'
  $map = @{}
  0..7 | ForEach-Object {
    $path = Join-Path $cache ("window-{0}.json" -f $_)
    if (-not (Test-Path -LiteralPath $path)) { throw "FAIL: preserved window-$_ missing after resume" }
    $map[$_] = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
  }
  return $map
}
function Get-CanonicalJobId([string]$dataDir) {
  $snap = Get-ProjectSnapshot $dataDir
  $job = @($snap.jobs | Where-Object { $_.jobType -eq 'canonical_vod_job' }) | Select-Object -First 1
  if (-not $job) { throw 'FAIL: canonical job missing' }
  return [string]$job.jobId
}

$samples = [System.Collections.Generic.List[object]]::new()
function Sample([string]$phase) {
  $m = Get-HostMetrics $data
  $m | Add-Member -NotePropertyName phase -NotePropertyValue $phase -Force
  $samples.Add($m)
  Assert-Pressure $m
  Log ("sample phase={0} mem={1}% avail={2}MB band={3} app={4}MB ff={5} py={6} gpu={7}" -f `
    $phase,$m.memPct,$m.availableMb,$m.pressureBand,$m.appWorkingSetMb,$m.ffmpegCount,$m.pythonCount,$m.gpuPct)
  return $m
}

$wallStart = Get-Date
$exeSha = Assert-FreezeIdentity
if (-not (Test-Path -LiteralPath $data)) { throw "Preserved data dir missing: $data" }
$guardPath = Join-Path $data 'tippy-guard-state.json'
if (-not (Test-Path -LiteralPath $guardPath)) { throw 'FAIL: tippy-guard-state.json missing' }
$guardState = Get-Content -LiteralPath $guardPath -Raw | ConvertFrom-Json
$hostBefore = Get-HostMetrics $data
Log ("prelaunch Guard pressure=$($guardState.pressureLevel) crash=$($guardState.crashRecovery) emergency=$($guardState.emergencyActive) hostBand=$($hostBefore.pressureBand) mem=$($hostBefore.memPct)%")
if ($guardState.pressureLevel -ne 'normal') { throw "STOP: Guard pressureLevel=$($guardState.pressureLevel) (need Normal)" }
if ($guardState.crashRecovery -or $guardState.emergencyActive -or $guardState.restartLoopBlocked) {
  throw "STOP: Guard lock crash=$($guardState.crashRecovery) emergency=$($guardState.emergencyActive) restartLoop=$($guardState.restartLoopBlocked)"
}
if ($hostBefore.pressureBand -ne 'normal') { throw "STOP: host Guard band $($hostBefore.pressureBand) (need Normal)" }
$cp0 = Get-Checkpoint $data
if (-not $cp0) { throw 'Preserved longform-checkpoint.json missing' }
if ([int]$cp0.lastCompletedIndex -ne $expectedLastCompleted) {
  throw "Unexpected lastCompletedIndex=$($cp0.lastCompletedIndex) expected=$expectedLastCompleted"
}
if ($cp0.status -ne 'cancelled') {
  throw "Unexpected checkpoint status=$($cp0.status) expected=cancelled"
}
$preJobId = Get-CanonicalJobId $data
if ($preJobId -ne $expectedJobId) { throw "FAIL: unexpected job id $preJobId" }
$preHashes = Get-PreservedWindowHashes $data
$preMtimes = Get-WindowArtifactMtimes $data
Log "pre_resume job=$preJobId checkpoint last=$($cp0.lastCompletedIndex) status=$($cp0.status) artifacts=$($preMtimes.Count)"
0..7 | ForEach-Object { Log ("pre_window_{0} {1}" -f $_, $preHashes[$_]) }
$preMtimesPath = Join-Path $storeMedia 'resume-window8-pre-mtimes.json'
$preMtimes.GetEnumerator() | ForEach-Object {
  [pscustomobject]@{ path = $_.Key; ticks = $_.Value }
} | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $preMtimesPath -Encoding utf8

Stop-CandidateOnly
Start-Sleep 1
$env:TIPPY_STREAMERSTIP_REACT_ROOT = $pinRoot
$env:TIPPY_DATA_DIR = $data
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $data 'webview'
$env:TIPPY_PROFILE = 'unified-longform-recovery'
$env:TIPPY_FASTER_WHISPER_PYTHON = 'E:\tippy-vod-tools\.venv\Scripts\python.exe'
$env:TIPPY_OCR_PYTHON = 'E:\tippy-vod-tools\ocr-cpu\Scripts\python.exe'
$env:TIPPY_VISION_PYTHON = 'E:\tippy-vod-tools\vision\Scripts\python.exe'
$env:TIPPY_PYTHON = $env:TIPPY_VISION_PYTHON
$env:TIPPY_WHISPER_MODEL = 'Systran/faster-whisper-small.en'
$env:HF_HOME = Join-Path $env:USERPROFILE '.cache\huggingface'
$env:HUGGINGFACE_HUB_CACHE = Join-Path $env:HF_HOME 'hub'
$env:HF_HUB_CACHE = $env:HUGGINGFACE_HUB_CACHE
Remove-Item Env:TIPPY_GUARD_CUSTOMER_AUTO_ADMIT -ErrorAction SilentlyContinue
Remove-Item Env:TIPPY_SAFE_STARTUP -ErrorAction SilentlyContinue

Log 'launching checkpoint-recovery freeze on preserved Recovery 30min'
Start-Process -FilePath $exe -WorkingDirectory $freeze
Start-Sleep 6
$hwnd = Get-Hwnd 90
$null = Cap $hwnd 'resume-w8-00-launch.png'
$null = Sample 'launch'
$root = Get-Root $hwnd
if (Invoke-NamedButton $root 'Resume in Safe Mode' 8) {
  Log 'Guard Resume in Safe Mode clicked after launch'
  Start-Sleep 4
}

# Open existing project (Home → Open Project / project card)
$root = Get-Root $hwnd
$opened = $false
if (Invoke-NamedButton $root 'Open Project' 8) { $opened = $true }
elseif (Invoke-ButtonMatch $root 'Open Project|Continue|proj_' 8) { $opened = $true }
Start-Sleep 3
$root = Get-Root $hwnd
# Project-level Resume Analysis (Phase 2.9 primary path)
$resumed = $false
if (Invoke-ButtonMatch $root 'Resume Analysis' 25) { $resumed = $true }
elseif (Invoke-NamedButton $root 'Resume Analysis' 10) { $resumed = $true }
else {
  # Activity center / paused card bridge
  if (Invoke-ButtonMatch $root 'Paused|View Progress|Cancelled' 10) {
    Start-Sleep 2
    $root = Get-Root $hwnd
    if (Invoke-ButtonMatch $root 'Resume Analysis' 20) { $resumed = $true }
    elseif (Invoke-NamedButton $root 'Resume' 10) { $resumed = $true }
  }
}
if (-not $resumed) {
  $null = Cap $hwnd 'resume-w8-01-resume-fail.png'
  throw 'FAIL: could not click Resume Analysis on preserved project'
}
Log 'Resume Analysis issued'
$null = Cap $hwnd 'resume-w8-01-resumed.png'
Start-Sleep 12
$null = Sample 'after_resume'
$postJobId = Get-CanonicalJobId $data
if ($postJobId -ne $expectedJobId) { throw "FAIL: resume created a new job $postJobId" }
Log "same_job_id $postJobId"

# Guard-deferred Resume if discovery paused under streaming_safe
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
    Log 'canonical running after Resume Analysis'
    break
  }
  if ($pausedCanon.Count -eq 0) { Start-Sleep 2; continue }
  Log 'canonical paused — Guard Resume'
  $root = Get-Root $hwnd
  Invoke-ButtonMatch $root 'Paused|View Progress' 8 | Out-Null
  Start-Sleep 2
  $root = Get-Root $hwnd
  if (Invoke-NamedButton $root 'Resume' 15) {
    Log 'Guard Resume clicked'
    Start-Sleep 8
    break
  }
  Start-Sleep 2
}

# Verify 0-7 not rewritten shortly after resume
Start-Sleep 20
$postEarly = Get-WindowArtifactMtimes $data
$rewrittenEarly = @()
foreach ($k in $preMtimes.Keys) {
  if ($postEarly.ContainsKey($k) -and $postEarly[$k] -ne $preMtimes[$k]) {
    if ($k -match 'lf-w([0-9]+)') {
      $idx = [int]$Matches[1]
      if ($idx -le $expectedLastCompleted) { $rewrittenEarly += $k }
    } elseif ($k -match 'window.?0?[0-7]([^0-9]|$)') {
      $rewrittenEarly += $k
    }
  }
}
$cpEarly = Get-Checkpoint $data
if ($cpEarly -and [int]$cpEarly.lastCompletedIndex -lt $expectedLastCompleted) {
  throw "FAIL: checkpoint went backwards $($cpEarly.lastCompletedIndex) < $expectedLastCompleted"
}
if ($rewrittenEarly.Count -gt 0) {
  $rewrittenEarly | Select-Object -First 15 | ForEach-Object { Log " rewritten $_" }
  throw "FAIL: completed window 0-7 artifacts rewritten early ($($rewrittenEarly.Count))"
}
Assert-PreservedWindowsUntouched $preHashes $data
$cacheDir = Join-Path $data 'projects\proj_b24b8e5874554de6bbe30e20bb08da3b\derived\media_2314a3efb2f6498292b7df8a693012d0\scanner-work\jobs\01239f271d25802a8750a2472ba80300599ad48b315ffaf1fe94b229d143a12e\analysis-cache\3d95dc98bb215d0db1c0f4d4bd5a157deb34ea7d5f1371783dff126d71290afa'
$firstNew = $null
8..41 | ForEach-Object {
  if (-not $firstNew -and (Test-Path -LiteralPath (Join-Path $cacheDir ("window-{0}.json" -f $_)))) { $firstNew = $_ }
}
if ($null -ne $cpEarly -and [int]$cpEarly.lastCompletedIndex -gt $expectedLastCompleted -and $firstNew -ne 8 -and -not (Test-Path (Join-Path $cacheDir 'window-8.json'))) {
  throw "FAIL: first new window was $firstNew, expected 8"
}
Log 'resume_skip_ok: windows 0-7 hashes unchanged (early check)'
Log ("post_resume_early last={0} status={1} firstNew={2}" -f $cpEarly.lastCompletedIndex, $cpEarly.status, $firstNew)

# Wait for analysis to complete windows through ~41 (no mid-run cancel)
$analysisStart = Get-Date
$analysisComplete = $false
$deadline = (Get-Date).AddMinutes(180)
while ((Get-Date) -lt $deadline) {
  $null = Sample 'analysis'
  $cp = Get-Checkpoint $data
  $snap = Get-ProjectSnapshot $data
  $jobStates = @($snap.jobs | ForEach-Object { "$($_.jobType):$($_.state):$($_.progress)" })
  Log ("analysis cp={0} last={1}/{2} jobs=[{3}] moments={4}" -f `
    $(if ($cp) { $cp.status } else { 'none' }), `
    $(if ($cp) { $cp.lastCompletedIndex } else { -1 }), `
    $expectedWindows, ($jobStates -join ','), $snap.moments.Count)

  $cpDone = $cp -and (
    $cp.windowsComplete -eq $true -or
    ($cp.status -eq 'completed' -and [int]$cp.lastCompletedIndex -ge ($expectedWindows - 2))
  )
  $running = @($snap.jobs | Where-Object { $_.state -match 'running|active|queued|pending|paused' })
  $root = Get-Root $hwnd
  $review = $root.FindFirst(
    [System.Windows.Automation.TreeScope]::Descendants,
    (New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::NameProperty, 'Review My Highlights')))
  if ($cpDone -and $running.Count -eq 0) { $analysisComplete = $true; break }
  if ($review -and $cpDone) { $analysisComplete = $true; break }
  Start-Sleep 8
}
$analysisSec = [math]::Round(((Get-Date) - $analysisStart).TotalSeconds, 1)
if (-not $analysisComplete) { throw "FAIL: analysis did not complete in time (${analysisSec}s)" }
Log "analysis_complete_sec=$analysisSec"
$null = Cap $hwnd 'resume-w8-02-analysis-done.png'
$cpFinal = Get-Checkpoint $data
if (-not $cpFinal -or [int]$cpFinal.lastCompletedIndex -lt ($expectedWindows - 2)) {
  throw "FAIL: insufficient window coverage last=$($cpFinal.lastCompletedIndex)"
}
if ([int]$cpFinal.lastCompletedIndex -lt $expectedLastCompleted) {
  throw "FAIL: lost preserved windows last=$($cpFinal.lastCompletedIndex)"
}

# Final rewrite check for windows 0-7
$postFinal = Get-WindowArtifactMtimes $data
$rewrittenFinal = @()
foreach ($k in $preMtimes.Keys) {
  if ($postFinal.ContainsKey($k) -and $postFinal[$k] -ne $preMtimes[$k]) {
    if ($k -match 'lf-w([0-9]+)') {
      $idx = [int]$Matches[1]
      if ($idx -le $expectedLastCompleted) { $rewrittenFinal += $k }
    }
  }
}
if ($rewrittenFinal.Count -gt 0) {
  $rewrittenFinal | Select-Object -First 20 | ForEach-Object { Log " rewritten $_" }
  throw "FAIL: windows 0-7 rewritten through completion ($($rewrittenFinal.Count))"
}
Assert-PreservedWindowsUntouched $preHashes $data
$finalJobId = Get-CanonicalJobId $data
if ($finalJobId -ne $expectedJobId) { throw "FAIL: job id changed to $finalJobId" }
if (-not (Test-Path -LiteralPath (Join-Path $cacheDir 'window-8.json'))) {
  throw 'FAIL: window-8 was not created after resume'
}
Log 'resume_skip_ok: windows 0-7 hashes preserved through completion'

# Post-analysis: review → short H+V → captions → library → open folder → restart → shutdown
$root = Get-Root $hwnd
Invoke-NamedButton $root 'Open Project' 8 | Out-Null
Start-Sleep 2
$root = Get-Root $hwnd
Invoke-NamedButton $root 'Review My Highlights' 8 | Out-Null
Start-Sleep 2
$snap = Get-ProjectSnapshot $data
$moments = @($snap.moments)
Log "moments=$($moments.Count)"
$usedManual = ($moments.Count -eq 0)
$root = Get-Root $hwnd
if (-not (Invoke-NamedButton $root 'Create Short' 15)) {
  foreach ($name in @('Export Horizontal','Export Vertical','Generate','Create Clip','Export')) {
    Invoke-NamedButton $root $name 3 | Out-Null
  }
}
$encodeStart = Get-Date
$shortDone = $false
$encodeDeadline = (Get-Date).AddMinutes(30)
while ((Get-Date) -lt $encodeDeadline) {
  $null = Sample 'encode'
  $shorts = @(Get-ChildItem -Path $data -Recurse -Filter 'short-*.mp4' -ErrorAction SilentlyContinue)
  if ($shorts.Count -ge 2 -and -not (Get-Process ffmpeg -ErrorAction SilentlyContinue)) {
    Start-Sleep 2; $shortDone = $true; break
  }
  if ($shorts.Count -eq 1) {
    $root = Get-Root $hwnd
    Invoke-NamedButton $root 'Export Vertical' 3 | Out-Null
    Invoke-NamedButton $root 'Export Horizontal' 3 | Out-Null
    Invoke-NamedButton $root 'Create Short' 3 | Out-Null
  }
  Start-Sleep 5
}
$encodeSec = [math]::Round(((Get-Date) - $encodeStart).TotalSeconds, 1)
if (-not $shortDone) { throw "FAIL: expected H+V short-*.mp4 (encode ${encodeSec}s)" }
$shorts = @(Get-ChildItem -Path $data -Recurse -Filter 'short-*.mp4' | Sort-Object LastWriteTime -Descending)
$probes = @()
foreach ($s in $shorts | Select-Object -First 4) {
  $json = ffprobe -v quiet -print_format json -show_format -show_streams $s.FullName | ConvertFrom-Json
  $vv = $json.streams | Where-Object codec_type -eq video | Select-Object -First 1
  $aa = $json.streams | Where-Object codec_type -eq audio | Select-Object -First 1
  $row = [pscustomobject]@{
    name = $s.Name; path = $s.FullName; duration = [math]::Round([double]$json.format.duration, 3)
    width = [int]$vv.width; height = [int]$vv.height; vcodec = $vv.codec_name; acodec = $aa.codec_name
  }
  $probes += $row
  Log ("probe {0} {1}s {2}x{3}" -f $row.name,$row.duration,$row.width,$row.height)
}
$h = $probes | Where-Object { $_.width -gt $_.height } | Select-Object -First 1
$v = $probes | Where-Object { $_.height -gt $_.width } | Select-Object -First 1
if (-not $h -or -not $v) { throw 'FAIL: missing H or V generate output' }

$captionEval = @()
foreach ($pf in @(Get-ChildItem -Path $data -Recurse -Filter 'project.json' -ErrorAction SilentlyContinue)) {
  try {
    $proj = Get-Content -LiteralPath $pf.FullName -Raw | ConvertFrom-Json
    foreach ($seq in @($proj.sequences)) {
      $caps = @($seq.captions)
      $captionEval += [pscustomobject]@{
        name = $seq.name; aspect = $seq.aspectRatio; captionCount = $caps.Count
      }
    }
  } catch {}
}
$libPath = Join-Path $data 'library.json'
if (-not (Test-Path -LiteralPath $libPath)) { throw 'FAIL: library.json missing' }
$lib = Get-Content -LiteralPath $libPath -Raw | ConvertFrom-Json
$exportItems = @($lib.items | Where-Object {
  $p = if ($_.sourcePath) { $_.sourcePath } else { $_.source_path }
  $p -and ($p -like '*short-*.mp4')
})
if ($exportItems.Count -lt 2) { throw "FAIL: Library registration incomplete ($($exportItems.Count))" }
Log "library_exports=$($exportItems.Count)"
$root = Get-Root $hwnd
Invoke-NamedButton $root 'Open Folder' 5 | Out-Null
$null = Cap $hwnd 'resume-w8-03-library.png'

Stop-CandidateOnly
Start-Sleep 2
$env:TIPPY_DATA_DIR = $data
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $data 'webview'
Start-Process -FilePath $exe -WorkingDirectory $freeze
Start-Sleep 8
$hwnd = Get-Hwnd 90
$null = Cap $hwnd 'resume-w8-04-restart.png'
$snap2 = Get-ProjectSnapshot $data
$persistOk = ($snap2.media.Count -gt 0)
Log "restart_persistence media=$($snap2.media.Count) moments=$($snap2.moments.Count) persistOk=$persistOk"
if (-not $persistOk) { throw 'FAIL: restart did not restore project media' }

Stop-CandidateOnly
Start-Sleep 2
$ffLeft = @(Get-Process ffmpeg -ErrorAction SilentlyContinue).Count
if ($ffLeft -gt 0) { throw "FAIL: ffmpeg still running ($ffLeft)" }

$totalSec = [math]::Round(((Get-Date) - $wallStart).TotalSeconds, 1)
$result = [ordered]@{
  session = 'resume-window8-30min'
  status = 'PASS'
  exeSha256 = $exeSha
  engineSha = $expectedEngine
  projectId = $projectId
  preResumeLastCompleted = $expectedLastCompleted
  checkpointFinal = @{
    status = $cpFinal.status
    lastCompletedIndex = $cpFinal.lastCompletedIndex
  }
  rewrittenWindows0to7 = $rewrittenFinal.Count
  timing = @{ analysisSec = $analysisSec; encodeSec = $encodeSec; totalWallSec = $totalSec }
  moments = $moments.Count
  usedManualClip = $usedManual
  horizontal = $h; vertical = $v
  captions = $captionEval
  libraryExports = $exportItems.Count
  restartPersistence = $persistOk
  autoAdmit = 'DISABLED'
  cleanShutdown = ($ffLeft -eq 0)
}
$metricsPath = Join-Path $storeMedia 'resume-window8-metrics.json'
$result | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $metricsPath -Encoding utf8
$summaryPath = Join-Path $storeMedia 'summary.json'
@{ '30-resume-window8' = $result } | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath $summaryPath -Encoding utf8
Log "SESSION resume-window8 PASS total=${totalSec}s metrics=$metricsPath"
Write-Host "PASS resume-from-window-8 complete"
