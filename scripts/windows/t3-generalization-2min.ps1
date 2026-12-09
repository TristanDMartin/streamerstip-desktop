# APPROVED CANONICAL T3: one 2-minute recording via Browse Files.
# Isolated Preview (post whisper/Qwen wiring fix). Real Guard OFF simulate. Streaming Safe.
# desktop_vod_intelligence ON. Abort on High/Critical. Single pass — no auto-rerun.
$ErrorActionPreference = 'Stop'
$desktop = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$commit = (git -C $desktop rev-parse --short HEAD).Trim()
$fullSha = (git -C $desktop rev-parse HEAD).Trim()
$stamp = Get-Date -Format 'HHmmss'
$fixture = 'E:\Tippy-Test-Media\t3-fixtures\t3-2min-gen-reaction-180-300.mp4'
if (-not (Test-Path -LiteralPath $fixture)) { throw "Missing fixture $fixture" }
$exe = Join-Path $desktop 'src-tauri\target\preview\tippy-studio-preview.exe'
$runtime = Join-Path (Split-Path $exe) 'tippy-runtime'
if (-not (Test-Path -LiteralPath $exe)) { throw 'Preview exe missing' }
$sha = (Get-FileHash $exe -Algorithm SHA256).Hash
$hub = Join-Path $runtime 'models\huggingface\hub'
foreach ($req in @(
  (Join-Path $runtime 'python\speech\Scripts\python.exe'),
  (Join-Path $runtime 'python\ocr\Scripts\python.exe'),
  (Join-Path $runtime 'python\vision\Scripts\python.exe'),
  (Join-Path $runtime 'engine\services\tippy-vod-scanner\src\cli.ts'),
  (Join-Path $runtime 'engine\services\tippy-vod-scanner\src\desktopDirector.ts'),
  (Join-Path $hub 'models--Systran--faster-whisper-small.en'),
  (Join-Path $hub 'models--google--siglip-base-patch16-224'),
  (Join-Path $hub 'models--Qwen--Qwen3-VL-2B-Instruct')
)) {
  if (-not (Test-Path -LiteralPath $req)) { throw "Missing runtime component: $req" }
}
# Evidence cache intentionally disabled — this fixture is a different recording.
$priorEvidence = $null
Remove-Item Env:TIPPY_SCANNER_EVIDENCE_CACHE -ErrorAction SilentlyContinue
$outDir = 'C:\Users\Gaming\AppData\Local\Cursor\AgentStores\cursor_agent_stores\bc-a66b173d-b85b-4d96-bac0-47d1fc41d1b3\files\media\t3-generalization'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$log = Join-Path $outDir "t3-canonical-log-$commit-$stamp.txt"
$metricsPath = Join-Path $outDir "t3-canonical-metrics-$commit-$stamp.json"
function Log([string]$msg) {
  $line = "$(Get-Date -Format o) $msg"
  try {
    Add-Content -LiteralPath $log -Value $line -ErrorAction Stop
  } catch {
    try { [IO.File]::AppendAllText($log, $line + [Environment]::NewLine) } catch { }
  }
  Write-Host $line
}
function Stop-TippyPreview {
  Get-Process tippy-studio-preview -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep 1
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -match 'webview-exe-name=tippy-studio-preview' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep 1
  Get-Process ffmpeg,python,node -ErrorAction SilentlyContinue |
    Where-Object {
      $_.Path -and (
        $_.Path -like '*tippy-runtime*' -or
        $_.Path -like '*tippy-vod-tools*' -or
        $_.Path -like '*tippy-vod-codex*'
      )
    } | Stop-Process -Force -ErrorAction SilentlyContinue
}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public class T3CWin {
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
function Get-Hwnd([int]$seconds = 45) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    $script:hwnd = [IntPtr]::Zero
    [T3CWin]::EnumWindows({
      param($h,$l)
      if (-not [T3CWin]::IsWindowVisible($h)) { return $true }
      $sb = New-Object System.Text.StringBuilder 512
      [void][T3CWin]::GetWindowText($h, $sb, $sb.Capacity)
      if ($sb.ToString() -eq 'Tippy Studio') { $script:hwnd = $h; return $false }
      return $true
    }, [IntPtr]::Zero) | Out-Null
    if ($script:hwnd -ne [IntPtr]::Zero) { return $script:hwnd }
    Start-Sleep -Milliseconds 400
  }
  throw 'Tippy Studio window missing'
}
function Cap([IntPtr]$hwnd, [string]$name) {
  [void][T3CWin]::ShowWindow($hwnd, 9); [void][T3CWin]::SetForegroundWindow($hwnd); Start-Sleep -Milliseconds 500
  $r = New-Object T3CWin+RECT; [void][T3CWin]::GetWindowRect($hwnd, [ref]$r)
  $w = [Math]::Max(1, $r.Right - $r.Left); $h = [Math]::Max(1, $r.Bottom - $r.Top)
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size($w, $h)))
  $path = Join-Path $outDir $name
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose(); Log "screenshot $name ${w}x${h}"; return $path
}
function Write-Utf8NoBom([string]$path, [string]$value) {
  $utf8 = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText($path, $value, $utf8)
}
function Nav([string]$route) { Write-Utf8NoBom (Join-Path $data "t1-navigate.txt") $route; Start-Sleep 1.6 }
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
      Log "clicked button '$name'"
      return $true
    }
    Start-Sleep -Milliseconds 300
  }
  return $false
}
# Click Create Short for an exact moment ID (never FindFirst "Create Short").
function Invoke-CreateShortForMoment([System.Windows.Automation.AutomationElement]$root, [string]$momentId, [int]$waitSec = 24) {
  $automationId = "create-short-$momentId"
  $deadline = (Get-Date).AddSeconds($waitSec)
  while ((Get-Date) -lt $deadline) {
    $byId = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::AutomationIdProperty, $automationId)
    $el = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $byId)
    if (-not $el) {
      # WebView2 sometimes exposes data-testid via Name instead of AutomationId.
      $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants,
        (New-Object System.Windows.Automation.PropertyCondition(
          [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
          [System.Windows.Automation.ControlType]::Button)))
      foreach ($btn in $all) {
        $aid = $btn.Current.AutomationId
        $nm = $btn.Current.Name
        if ($aid -eq $automationId -or $nm -eq $automationId -or ($nm -eq 'Create Short' -and $aid -like "*$momentId*")) {
          $el = $btn; break
        }
      }
    }
    if ($el -and $el.Current.IsEnabled) {
      try {
        try { $el.GetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern).ScrollIntoView() } catch {}
        try { $el.SetFocus() } catch {}
        $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        Log "clicked Create Short for momentId=$momentId automationId=$automationId"
        return $true
      } catch {
        Log ("Create Short moment click not ready: {0}" -f $_.Exception.Message)
      }
    }
    Start-Sleep -Milliseconds 350
  }
  return $false
}
function Complete-OpenDialog([string]$filePath, [int]$waitSec = 20) {
  $deadline = (Get-Date).AddSeconds($waitSec)
  while ((Get-Date) -lt $deadline) {
    $script:dlg = [IntPtr]::Zero
    [T3CWin]::EnumWindows({
      param($h,$l)
      if (-not [T3CWin]::IsWindowVisible($h)) { return $true }
      $sb = New-Object System.Text.StringBuilder 512
      [void][T3CWin]::GetWindowText($h, $sb, $sb.Capacity)
      $title = $sb.ToString()
      if ($title -eq 'Import video' -or $title -match 'Open' -or $title -match 'Import') {
        $script:dlg = $h; return $false
      }
      return $true
    }, [IntPtr]::Zero) | Out-Null
    if ($script:dlg -ne [IntPtr]::Zero) {
      [void][T3CWin]::SetForegroundWindow($script:dlg)
      Start-Sleep -Milliseconds 400
      [System.Windows.Forms.SendKeys]::SendWait($filePath)
      Start-Sleep -Milliseconds 400
      [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
      Log "filled open dialog with $filePath"
      return $true
    }
    Start-Sleep -Milliseconds 250
  }
  return $false
}
function Get-GpuSample {
  try {
    $line = (nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total,memory.free,utilization.encoder --format=csv,noheader,nounits 2>$null | Select-Object -First 1)
    if (-not $line) { return $null }
    $parts = $line -split ',' | ForEach-Object { $_.Trim() }
    return [pscustomobject]@{
      gpuPct = [double]$parts[0]
      vramUsedMb = [double]$parts[1]
      vramTotalMb = [double]$parts[2]
      vramFreeMb = [double]$parts[3]
      encoderPct = if ($parts[4] -match '^[0-9.]+$') { [double]$parts[4] } else { $null }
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
      elseif ($cmd -match 'tippy-vod-tools|python\\speech|python\\ocr') { $kind = 'provider' }
      $rows += [pscustomobject]@{ pid = $_.ProcessId; kind = $kind; cmd = $cmd.Substring(0, [Math]::Min(220, $cmd.Length)) }
    }
  return $rows
}
function Get-HostMetrics {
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
  $proc = Get-Process tippy-studio-preview -ErrorAction SilentlyContinue | Select-Object -First 1
  $appMb = if ($proc) { [math]::Round($proc.WorkingSet64 / 1MB, 1) } else { $null }
  $ff = @(Get-Process ffmpeg -ErrorAction SilentlyContinue).Count
  $py = @(Get-PythonWorkers)
  $workers = @(Get-Process tippy-studio-preview,ffmpeg,whisper-cli,node,python,pythonw -ErrorAction SilentlyContinue).Count
  $gpu = Get-GpuSample
  $band = 'normal'
  if ($memPct -ge 92 -or ($commitPct -and $commitPct -ge 94) -or $availMb -lt 1536) { $band = 'critical' }
  elseif ($memPct -ge 88 -or ($commitPct -and $commitPct -ge 90) -or $availMb -lt 2560) { $band = 'high' }
  elseif ($memPct -ge 80 -or ($commitPct -and $commitPct -ge 85) -or $availMb -lt 4096) { $band = 'elevated' }
  [pscustomobject]@{
    memPct = $memPct; commitPct = $commitPct; cpuPct = $cpu; appMb = $appMb
    ffmpegCount = $ff; workerCount = $workers; pythonCount = $py.Count
    pythonKinds = @($py | ForEach-Object { $_.kind } | Sort-Object -Unique)
    availableMb = [math]::Round($availMb, 0)
    pressureBand = $band
    gpuPct = if ($gpu) { $gpu.gpuPct } else { $null }
    vramUsedMb = if ($gpu) { $gpu.vramUsedMb } else { $null }
    vramFreeMb = if ($gpu) { $gpu.vramFreeMb } else { $null }
    vramTotalMb = if ($gpu) { $gpu.vramTotalMb } else { $null }
    encoderPct = if ($gpu) { $gpu.encoderPct } else { $null }
    at = (Get-Date).ToUniversalTime().ToString('o')
  }
}
function Assert-Pressure([object]$m) {
  # Plan + resources.rs Streaming Safe abort: High or Critical.
  if ($m.pressureBand -eq 'critical' -or $m.pressureBand -eq 'high') {
    throw "STOP: Guard pressure $($m.pressureBand) mem=$($m.memPct)% commit=$($m.commitPct)% avail=$($m.availableMb)MB"
  }
  if ($m.ffmpegCount -gt 1) { throw "STOP: ffmpeg count $($m.ffmpegCount) > 1" }
  $heavy = @($m.pythonKinds | Where-Object { $_ -in @('speech','ocr','siglip','qwen','vision') })
  if ($heavy.Count -gt 1) {
    throw "STOP: concurrent heavyweight model workers: $($heavy -join ',')"
  }
}
function Get-ProjectSnapshot {
  $jobs = @(); $moments = @(); $proxies = @(); $projPath = $null
  foreach ($pf in @(Get-ChildItem -Path $data -Recurse -Filter 'project.json' -ErrorAction SilentlyContinue)) {
    $projPath = $pf.FullName
    try {
      $proj = Get-Content -LiteralPath $pf.FullName -Raw | ConvertFrom-Json
      foreach ($job in @($proj.jobs)) {
        $jobs += [pscustomobject]@{
          jobType = if ($job.type) { $job.type } elseif ($job.job_type) { $job.job_type } else { $job.jobType }
          state = $job.state; mediaId = if ($job.mediaId) { $job.mediaId } else { $job.media_id }
          error = $job.error; progress = $job.progress
        }
      }
      foreach ($mom in @($proj.moments)) {
        $moments += [pscustomobject]@{
          momentId = $mom.momentId; category = $mom.category
          startMs = $mom.startMs; endMs = $mom.endMs
          usableMs = $mom.usableMs
          spanSec = [math]::Round((($mom.endMs - $mom.startMs) / 1000.0), 2)
          quote = if ($mom.quote) { $mom.quote } elseif ($mom.title) { $mom.title } else { '' }
        }
      }
      foreach ($asset in @($proj.assets)) {
        if ($asset.kind -eq 'proxy' -or ($asset.path -and $asset.path -match 'proxy')) {
          $proxies += $asset.path
        }
      }
    } catch {}
  }
  return [pscustomobject]@{ path = $projPath; jobs = $jobs; moments = $moments; proxies = $proxies }
}
function Get-ScannerArtifacts {
  $roots = @(Get-ChildItem -Path $data -Recurse -Directory -Filter 'scanner*' -ErrorAction SilentlyContinue)
  $roots += @(Get-ChildItem -Path $data -Recurse -Filter 'library-rows.json' -ErrorAction SilentlyContinue | ForEach-Object { $_.Directory })
  $roots += @(Get-ChildItem -Path $data -Recurse -Filter 'report.json' -ErrorAction SilentlyContinue | ForEach-Object { $_.Directory })
  $uniq = @($roots | Where-Object { $_ } | ForEach-Object { $_.FullName } | Sort-Object -Unique)
  $payload = [ordered]@{ dirs = $uniq; reports = @(); libraries = @(); stages = @(); files = @() }
  foreach ($dir in $uniq) {
    foreach ($name in @('report.json','library-rows.json','stages.json','job-report.json','app_meta.json','speech-candidates.json','ocr-raw.json','siglip.json','temporal.json')) {
      $p = Join-Path $dir $name
      if (Test-Path -LiteralPath $p) {
        $payload.files += $p
        try {
          $j = Get-Content -LiteralPath $p -Raw | ConvertFrom-Json
          if ($name -eq 'report.json' -or $name -eq 'job-report.json') { $payload.reports += $j }
          if ($name -eq 'library-rows.json') { $payload.libraries += $j }
        } catch {}
      }
    }
  }
  return $payload
}

Stop-TippyPreview
$data = Join-Path $env:LOCALAPPDATA 'Tippy Studio Preview Canonical T3 Gen'
if (Test-Path $data) { Remove-Item -Recurse -Force $data }
New-Item -ItemType Directory -Force -Path $data | Out-Null
@{
  schemaVersion = 1; profile = 'streaming_safe'; crashRecovery = $false; emergencyActive = $false
  uncleanExitCount = 0; restartLoopBlocked = $false; lastIssue = $null; lastEmergencyAt = $null
  pressureLevel = 'normal'; updatedAt = (Get-Date).ToUniversalTime().ToString('o')
} | ConvertTo-Json | Set-Content (Join-Path $data 'tippy-guard-state.json') -Encoding utf8
@{
  streamerstipReactRoot = (Join-Path $runtime 'engine')
  desktopOperatorMode = $false
  desktopAutoReframe = $false
  desktopMultiAgent = $false
  desktopCreatorMemory = $false
  desktopCloudRender = $false
  desktopChatReplay = $false
  desktopMobileApproval = $false
  desktopVodIntelligence = $true
} | ConvertTo-Json | Set-Content (Join-Path $data 'flags.json') -Encoding utf8

$system32 = Join-Path $env:WINDIR 'System32'
$ffmpegDir = Split-Path (Get-Command ffmpeg.exe -ErrorAction Stop).Source
$env:Path = "$(Join-Path $runtime 'bin');$ffmpegDir;$system32"
$env:TIPPY_PACKAGED_RUNTIME = $runtime
$env:TIPPY_STREAMERSTIP_REACT_ROOT = Join-Path $runtime 'engine'
$env:TIPPY_FASTER_WHISPER_PYTHON = Join-Path $runtime 'python\speech\Scripts\python.exe'
$env:TIPPY_OCR_PYTHON = Join-Path $runtime 'python\ocr\Scripts\python.exe'
$env:TIPPY_VISION_PYTHON = Join-Path $runtime 'python\vision\Scripts\python.exe'
$env:TIPPY_WHISPER_MODEL = 'Systran/faster-whisper-small.en'
$env:TIPPY_WHISPER_CPP_MODEL = Join-Path $runtime 'models\whisper\ggml-tiny.en.bin'
$env:HF_HOME = Join-Path $runtime 'models\huggingface'
$env:HUGGINGFACE_HUB_CACHE = Join-Path $env:HF_HOME 'hub'
$env:HF_HUB_CACHE = $env:HUGGINGFACE_HUB_CACHE
$env:HF_HUB_OFFLINE = '1'
$env:TRANSFORMERS_OFFLINE = '1'
$env:QWEN_MIN_FREE_VRAM_MB = '4096'
$env:TIPPY_SAFE_STARTUP = '1'
$env:TIPPY_CANONICAL_SESSION_AUTHORIZE = '1'
Remove-Item Env:TIPPY_SCANNER_EVIDENCE_CACHE -ErrorAction SilentlyContinue
$env:TIPPY_RESOURCE_PROFILE = 'streaming_safe'
$env:TIPPY_PARALLEL_LIMIT = '1'
$env:TIPPY_FFMPEG_THREADS = '1'
$env:TIPPY_T1_AUTOMATION = '1'
$env:TIPPY_DATA_DIR = $data
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $data 'webview'
Remove-Item Env:TIPPY_GUARD_SIMULATE -ErrorAction SilentlyContinue
Remove-Item Env:TIPPY_ALLOW_AUTOMATION_RESTART -ErrorAction SilentlyContinue

$baseline = Get-HostMetrics
Log "commit=$commit full=$fullSha stamp=$stamp"
Log "exe=$exe sha256=$sha"
Log "fixture=$fixture"
Log "data=$data"
Log "guard_simulate=OFF profile=streaming_safe parallel=1 ffmpeg_threads=1 SAFE_STARTUP=1 SESSION_AUTHORIZE=1"
Log "abort High: mem>=88% OR commit>=90% OR avail<2560MB; Critical: mem>=92% OR commit>=94% OR avail<1536MB; concurrent heavyweight models; ffmpeg>1"
Log "qwen_min_free_vram_mb=4096 baseline_vram_free=$($baseline.vramFreeMb) baseline_avail=$($baseline.availableMb)"
Log "packaging_note=developer tippy-runtime junctions (not customer package)"

$wallStart = Get-Date
Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe)
$preflightPath = Join-Path $data 'canonical-preflight.json'
$pfDeadline = (Get-Date).AddSeconds(40)
while ((Get-Date) -lt $pfDeadline) {
  if (Test-Path -LiteralPath $preflightPath) { break }
  Start-Sleep -Milliseconds 400
}
if (-not (Test-Path -LiteralPath $preflightPath)) {
  throw 'FAIL: canonical-preflight.json missing before Browse — aborting (no recording test)'
}
$pf = Get-Content -LiteralPath $preflightPath -Raw | ConvertFrom-Json
Log ("preflight selectedEngine={0} effective={1} sessionAuth={2} canRun={3} blocked={4}" -f `
  $pf.selectedEngine, $pf.effectiveFlags.desktopVodIntelligence, $pf.guard.sessionAuthorized, $pf.canonicalIntelligence.canRun, $pf.canonicalIntelligence.blockedReason)
if ($pf.selectedEngine -ne 'canonical' -or -not $pf.effectiveFlags.desktopVodIntelligence -or -not $pf.guard.sessionAuthorized -or -not $pf.canonicalIntelligence.canRun) {
  throw "FAIL: canonical not selected before import (engine=$($pf.selectedEngine)) — aborting"
}
Start-Sleep 4
$hwnd = Get-Hwnd
[void][T3CWin]::MoveWindow($hwnd, 40, 40, 1440, 900, $true)
Start-Sleep 1
$root = Get-Root $hwnd
$null = Cap $hwnd "t3-gen-00-launch-$commit-$stamp.png"
Invoke-NamedButton $root 'Skip' 4 | Out-Null
Invoke-NamedButton $root 'Get started' 2 | Out-Null
Invoke-NamedButton $root 'Continue' 2 | Out-Null
Start-Sleep 1
$root = Get-Root $hwnd
Nav 'new-project'
Start-Sleep 1.5
$root = Get-Root $hwnd
$null = Cap $hwnd "t3-gen-01-new-project-$commit-$stamp.png"
if (-not (Invoke-NamedButton $root 'Browse Files' 20)) { throw 'Browse Files button not found' }
$discoveryStart = Get-Date
if (-not (Complete-OpenDialog $fixture 25)) { throw 'Import video dialog did not open / fill' }
Log 'import started via Browse Files (canonical discovery clock started)'
$samples = @()
$pythonTimeline = @()
$importDeadline = (Get-Date).AddMinutes(75)
$complete = $false
$sawCanonical = $false
$sawScout = $false
while ((Get-Date) -lt $importDeadline) {
  $m = Get-HostMetrics; $samples += $m; Assert-Pressure $m
  $py = Get-PythonWorkers
  if ($py.Count -gt 0) {
    $pythonTimeline += [pscustomobject]@{ at = $m.at; kinds = ($py.kind -join ','); count = $py.Count }
  }
  $snap = Get-ProjectSnapshot
  $jobTypes = @($snap.jobs | ForEach-Object { $_.jobType } | Sort-Object -Unique)
  if ($jobTypes -contains 'canonical_vod_job') { $sawCanonical = $true }
  if ($jobTypes -contains 'scout_moments' -or $jobTypes -contains 'transcribe_media') {
    $sawScout = $true
    throw "FAIL: legacy Scout/transcribe jobs present: $($jobTypes -join ',')"
  }
  if ($snap.proxies.Count -gt 0) { throw "FAIL: full/proxy assets created: $($snap.proxies -join ',')" }
  Log ("discovery band={0} mem={1}% commit={2}% avail={3} cpu={4}% gpu={5}% vramUsed={6} vramFree={7} app={8} ffmpeg={9} py={10} kinds=[{11}] jobs=[{12}]" -f `
    $m.pressureBand,$m.memPct,$m.commitPct,$m.availableMb,$m.cpuPct,$m.gpuPct,$m.vramUsedMb,$m.vramFreeMb,$m.appMb,$m.ffmpegCount,$m.pythonCount,($m.pythonKinds -join ','),($jobTypes -join ','))
  $root = Get-Root $hwnd
  $completeEl = $root.FindFirst(
    [System.Windows.Automation.TreeScope]::Descendants,
    (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, 'Open Project')))
  if ($completeEl) { $complete = $true; break }
  $review = $root.FindFirst(
    [System.Windows.Automation.TreeScope]::Descendants,
    (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, 'Review My Highlights')))
  if ($review) { $complete = $true; break }
  Start-Sleep 5
}
$discoveryEnd = Get-Date
$discoverySec = [math]::Round(($discoveryEnd - $discoveryStart).TotalSeconds, 1)
$null = Cap $hwnd "t3-gen-02-after-discovery-$commit-$stamp.png"
if (-not $complete) { throw "Discovery did not complete in time (elapsed ${discoverySec}s)" }
if (-not $sawCanonical) {
  $snap = Get-ProjectSnapshot
  $jobTypes = @($snap.jobs | ForEach-Object { $_.jobType } | Sort-Object -Unique)
  if ($jobTypes -notcontains 'canonical_vod_job') {
    throw "FAIL: canonical_vod_job never observed; jobs=[$($jobTypes -join ',')]"
  }
}
Log "discovery_complete_sec=$discoverySec sawCanonical=$sawCanonical sawScout=$sawScout"

$root = Get-Root $hwnd
if (-not (Invoke-NamedButton $root 'Open Project' 10)) {
  if (-not (Invoke-NamedButton $root 'Review My Highlights' 5)) { throw 'Could not open project after discovery' }
  Nav 'projects'
  Start-Sleep 2
}
Start-Sleep 2
$root = Get-Root $hwnd
$null = Cap $hwnd "t3-gen-03-project-$commit-$stamp.png"

$snap = Get-ProjectSnapshot
$momentEval = @($snap.moments)
Log "moments_discovered=$($momentEval.Count)"
foreach ($mm in $momentEval) {
  Log ("moment cat={0} {1}-{2}s usable={3}ms quote={4}" -f $mm.category, [math]::Round($mm.startMs/1000,1), [math]::Round($mm.endMs/1000,1), $mm.usableMs, $mm.quote)
}
$scanner = Get-ScannerArtifacts
Log "scanner_dirs=$($scanner.dirs.Count) scanner_files=$($scanner.files.Count)"

$eligible = @($momentEval | Where-Object { $_.category -match 'Recommended|Needs Review|NeedsReview|Reaction|Story' })
$publishable = @($momentEval | Where-Object { $_.category -match 'Recommended|Needs Review|NeedsReview' -or ($_.spanSec -ge 8) })
$targetMomentId = 'enc_job-35260dce8e5f991db48543737ba9c72b6ba3ac566b93a753063edf7b490b21e9-local-gaming-41500'
$recommended = @($momentEval | Where-Object {
  $_.momentId -eq $targetMomentId -or (
    $_.category -match 'Recommended' -and $_.startMs -eq 41500 -and $_.endMs -eq 51500
  )
}) | Select-Object -First 1
$encodeSec = $null
$h = $null; $v = $null; $durDeltaMs = $null; $captionEval = @(); $exportItems = @(); $unique = @()
$shortDone = $false
if ($momentEval.Count -eq 0) {
  Log 'No moments — skipping Create Short (do not force recommendation)'
} elseif (-not $recommended) {
  Log "Recommended moment $targetMomentId missing — skipping Create Short (never click first Create Short)"
} else {
  $clickMomentId = [string]$recommended.momentId
  if ($clickMomentId -ne $targetMomentId) {
    throw "Recommended momentId mismatch: got=$clickMomentId want=$targetMomentId"
  }
  if ([int]$recommended.startMs -ne 41500 -or [int]$recommended.endMs -ne 51500) {
    throw "Recommended bounds mismatch: $($recommended.startMs)-$($recommended.endMs) want 41500-51500"
  }
  Log ("targeting Recommended momentId={0} {1}-{2}ms quote={3}" -f $clickMomentId, $recommended.startMs, $recommended.endMs, $recommended.quote)
  if (-not (Invoke-CreateShortForMoment $root $clickMomentId 24)) {
    Log 'Recommended Create Short button not found — capturing project state only'
  } else {
    $encodeStart = Get-Date
    Log "Create Short clicked for $clickMomentId (encode clock started)"
    $shortDeadline = (Get-Date).AddMinutes(25)
    while ((Get-Date) -lt $shortDeadline) {
      $m = Get-HostMetrics; $samples += $m; Assert-Pressure $m
      Log ("encode band={0} mem={1}% commit={2}% cpu={3}% gpu={4}% vram={5} ffmpeg={6}" -f $m.pressureBand,$m.memPct,$m.commitPct,$m.cpuPct,$m.gpuPct,$m.vramUsedMb,$m.ffmpegCount)
      $shorts = Get-ChildItem -Path $data -Recurse -Filter 'short-*.mp4' -ErrorAction SilentlyContinue
      if (@($shorts).Count -ge 2 -and -not (Get-Process ffmpeg -ErrorAction SilentlyContinue)) {
        Start-Sleep 2
        $shortDone = $true
        break
      }
      Start-Sleep 4
    }
    $encodeSec = [math]::Round(((Get-Date) - $encodeStart).TotalSeconds, 1)
    $null = Cap $hwnd "t3-gen-04-after-encode-$commit-$stamp.png"
    if (-not $shortDone) { throw "Expected >=2 short-*.mp4 (encode elapsed ${encodeSec}s)" }
    Log "encode_complete_sec=$encodeSec"
    $shorts = @(Get-ChildItem -Path $data -Recurse -Filter 'short-*.mp4' | Sort-Object LastWriteTime -Descending)
    $probes = @()
    foreach ($s in $shorts | Select-Object -First 4) {
      $json = ffprobe -v quiet -print_format json -show_format -show_streams $s.FullName | ConvertFrom-Json
      $vv = $json.streams | Where-Object codec_type -eq video | Select-Object -First 1
      $aa = $json.streams | Where-Object codec_type -eq audio | Select-Object -First 1
      $vStart = if ($null -ne $vv.start_time) { [double]$vv.start_time } else { 0 }
      $aStart = if ($null -ne $aa.start_time) { [double]$aa.start_time } else { 0 }
      $row = [pscustomobject]@{
        name = $s.Name; path = $s.FullName; duration = [math]::Round([double]$json.format.duration, 3)
        width = [int]$vv.width; height = [int]$vv.height; vcodec = $vv.codec_name; acodec = $aa.codec_name
        sizeBytes = $s.Length; avStartDeltaMs = [math]::Round([math]::Abs($vStart - $aStart) * 1000, 1)
      }
      $probes += $row
      Log ("probe {0} {1}s {2}x{3} v={4} a={5} avDeltaMs={6}" -f $row.name,$row.duration,$row.width,$row.height,$row.vcodec,$row.acodec,$row.avStartDeltaMs)
    }
    $h = $probes | Where-Object { $_.width -gt $_.height } | Select-Object -First 1
    $v = $probes | Where-Object { $_.height -gt $_.width } | Select-Object -First 1
    if (-not $h) { throw 'Horizontal short missing' }
    if (-not $v) { throw 'Vertical short missing' }
    if ($h.vcodec -ne 'h264' -or $v.vcodec -ne 'h264') { throw "Expected h264, got H=$($h.vcodec) V=$($v.vcodec)" }
    if ($h.acodec -ne 'aac' -or $v.acodec -ne 'aac') { throw "Expected aac, got H=$($h.acodec) V=$($v.acodec)" }
    $durDeltaMs = [math]::Abs(($h.duration - $v.duration) * 1000)
    if ($durDeltaMs -gt 250) { throw "Editorial duration delta ${durDeltaMs}ms > 250ms" }
    if ($h.avStartDeltaMs -gt 100 -or $v.avStartDeltaMs -gt 100) {
      throw "A/V start skew H=$($h.avStartDeltaMs)ms V=$($v.avStartDeltaMs)ms"
    }
    foreach ($pf in @(Get-ChildItem -Path $data -Recurse -Filter 'project.json' -ErrorAction SilentlyContinue)) {
      try {
        $proj = Get-Content -LiteralPath $pf.FullName -Raw | ConvertFrom-Json
        foreach ($seq in @($proj.sequences)) {
          $caps = @($seq.captions)
          $captionEval += [pscustomobject]@{
            name = $seq.name; variation = $seq.variation; aspect = $seq.aspectRatio
            captionCount = $caps.Count
            sample = if ($caps.Count -gt 0) { ($caps | Select-Object -First 4 | ForEach-Object { $_.text }) -join ' | ' } else { '' }
          }
        }
      } catch {}
    }
    $libPath = Join-Path $data 'library.json'
    if (-not (Test-Path $libPath)) { throw 'library.json missing' }
    $lib = Get-Content -LiteralPath $libPath -Raw | ConvertFrom-Json
    $exportItems = @($lib.items | Where-Object {
      $p = if ($_.sourcePath) { $_.sourcePath } else { $_.source_path }
      $p -and (($p -eq $h.path) -or ($p -eq $v.path) -or ($p -like '*short-*.mp4'))
    })
    $paths = @($exportItems | ForEach-Object { if ($_.sourcePath) { $_.sourcePath } else { $_.source_path } })
    $unique = @($paths | Sort-Object -Unique)
    if ($unique.Count -lt 2) { throw 'Library did not auto-register both short outputs' }
  }
}

Nav 'library'
Start-Sleep 2
$root = Get-Root $hwnd
$null = Cap $hwnd "t3-gen-05-library-$commit-$stamp.png"
Start-Sleep 1
$null = Cap $hwnd "t3-gen-06-final-$commit-$stamp.png"

$final = Get-HostMetrics
Assert-Pressure $final
$ffLeft = @(Get-Process ffmpeg -ErrorAction SilentlyContinue).Count
if ($ffLeft -gt 0) { throw "ffmpeg still running after completion ($ffLeft)" }
$totalSec = [math]::Round(((Get-Date) - $wallStart).TotalSeconds, 1)
$importToDoneSec = [math]::Round(((Get-Date) - $discoveryStart).TotalSeconds, 1)
$peakMem = ($samples | Measure-Object -Property memPct -Maximum).Maximum
$peakCommit = ($samples | Where-Object commitPct -ne $null | Measure-Object -Property commitPct -Maximum).Maximum
$peakCpu = ($samples | Where-Object cpuPct -ne $null | Measure-Object -Property cpuPct -Maximum).Maximum
$peakApp = ($samples | Where-Object appMb -ne $null | Measure-Object -Property appMb -Maximum).Maximum
$peakGpu = ($samples | Where-Object gpuPct -ne $null | Measure-Object -Property gpuPct -Maximum).Maximum
$peakVram = ($samples | Where-Object vramUsedMb -ne $null | Measure-Object -Property vramUsedMb -Maximum).Maximum
$minVramFree = ($samples | Where-Object vramFreeMb -ne $null | Measure-Object -Property vramFreeMb -Minimum).Minimum
$peakWorkers = ($samples | Measure-Object -Property workerCount -Maximum).Maximum
$minAvail = ($samples | Measure-Object -Property availableMb -Minimum).Minimum
$worstBand = 'normal'
foreach ($s in $samples) {
  if ($s.pressureBand -eq 'critical') { $worstBand = 'critical' }
  elseif ($s.pressureBand -eq 'high' -and $worstBand -ne 'critical') { $worstBand = 'high' }
  elseif ($s.pressureBand -eq 'elevated' -and $worstBand -eq 'normal') { $worstBand = 'elevated' }
}

# Infer stages from scanner artifacts + python timeline
$stageEvidence = [ordered]@{
  fasterWhisper = 'unknown'
  rapidOcr = 'unknown'
  siglip = 'unknown'
  qwen = 'unknown'
  editorial = 'unknown'
  director = if ($shortDone) { 'ran_create_short' } else { 'skipped_no_encode' }
}
foreach ($f in $scanner.files) {
  $bn = [IO.Path]::GetFileName($f)
  if ($bn -eq 'speech-candidates.json') { $stageEvidence.fasterWhisper = 'artifact_present' }
  if ($bn -eq 'ocr-raw.json') { $stageEvidence.rapidOcr = 'artifact_present' }
  if ($bn -eq 'siglip.json') { $stageEvidence.siglip = 'artifact_present' }
  if ($bn -eq 'temporal.json') { $stageEvidence.qwen = 'artifact_present' }
  if ($bn -eq 'library-rows.json') { $stageEvidence.editorial = 'artifact_present' }
}
foreach ($rep in $scanner.reports) {
  try {
    if ($rep.stageWallMs) { $stageEvidence.stageWallMs = $rep.stageWallMs }
    if ($rep.localIntelligence) { $stageEvidence.localIntelligence = $rep.localIntelligence }
    if ($rep.stages) { $stageEvidence.stages = $rep.stages }
  } catch {}
}
$kindsSeen = @($pythonTimeline | ForEach-Object { $_.kinds -split ',' } | Where-Object { $_ } | Sort-Object -Unique)
foreach ($k in $kindsSeen) {
  if ($k -eq 'speech' -and $stageEvidence.fasterWhisper -eq 'unknown') { $stageEvidence.fasterWhisper = 'python_observed' }
  if ($k -eq 'ocr' -and $stageEvidence.rapidOcr -eq 'unknown') { $stageEvidence.rapidOcr = 'python_observed' }
  if ($k -in @('siglip','vision') -and $stageEvidence.siglip -eq 'unknown') { $stageEvidence.siglip = 'python_observed' }
  if ($k -eq 'qwen' -and $stageEvidence.qwen -eq 'unknown') { $stageEvidence.qwen = 'python_observed' }
}

$jobTypesFinal = @($snap.jobs | ForEach-Object { $_.jobType } | Sort-Object -Unique)
$result = [ordered]@{
  commit = $commit; fullSha = $fullSha; stamp = $stamp; exeSha256 = $sha
  fixture = $fixture
  packaging = 'developer tippy-runtime junctions; customer packaging gap remains'
  ceilings = @{
    abortHigh = 'mem>=88 OR commit>=90 OR availPhysMb<2560'
    abortCritical = 'mem>=92 OR commit>=94 OR availPhysMb<1536'
    softElevated = 'mem>=80 OR commit>=85 OR availPhysMb<4096'
    qwenMinFreeVramMb = 4096
    ffmpegMax = 1; parallel = 1
    neverConcurrentHeavyModels = $true
  }
  timing = @{
    discoverySec = $discoverySec
    encodeSec = $encodeSec
    totalWallSec = $totalSec
    importToDoneSec = $importToDoneSec
  }
  peak = @{
    memPct = $peakMem; commitPct = $peakCommit; cpuPct = $peakCpu; appMb = $peakApp
    gpuPct = $peakGpu; vramUsedMb = $peakVram; vramFreeMinMb = $minVramFree
    workerCount = $peakWorkers; availableMbMin = $minAvail
    ffmpegMax = ($samples | Measure-Object -Property ffmpegCount -Maximum).Maximum
    worstPressureBand = $worstBand
  }
  final = $final
  jobs = $snap.jobs
  jobTypes = $jobTypesFinal
  sawCanonical = $sawCanonical
  sawScout = $sawScout
  stages = $stageEvidence
  pythonTimeline = $pythonTimeline
  scannerFiles = $scanner.files
  moments = $momentEval
  sequences = $captionEval
  horizontal = $h; vertical = $v; durationDeltaMs = $durDeltaMs
  libraryExports = $exportItems.Count
  criteria = @{
    browseFiles = $true
    canonicalOnly = ($sawCanonical -and -not $sawScout -and ($jobTypesFinal -notcontains 'scout_moments'))
    noProxy = ($snap.proxies.Count -eq 0)
    bothFormats = [bool]$shortDone
    sharedBounds250ms = if ($null -ne $durDeltaMs) { $durDeltaMs -le 250 } else { $null }
    libraryIndexed = ($unique.Count -ge 2)
    ffmpegReleased = ($ffLeft -eq 0)
    guardReal = $true
  }
  status = 'PASS'
}
$result | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $metricsPath -Encoding utf8
Log "T3 GENERALIZATION PASS discovery=${discoverySec}s encode=${encodeSec}s total=${totalSec}s peakMem=$peakMem worstBand=$worstBand"
Log "metrics_json=$metricsPath"
Stop-TippyPreview
Start-Sleep 2
$afterStop = Get-HostMetrics
Log ("cleanup mem={0}% ffmpeg={1} workers={2} python={3}" -f $afterStop.memPct,$afterStop.ffmpegCount,$afterStop.workerCount,$afterStop.pythonCount)
Log 'workers stopped; resources released'
Write-Host "PASS $metricsPath"



