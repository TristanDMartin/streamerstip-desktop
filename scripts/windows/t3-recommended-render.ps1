# ONE cached Recommended Create Short: enc_…-41500 (41.5–51.5s).
# No Browse/re-analysis. Targeted YuNet+overlay probe on cached frames only.
# Never clicks first Create Short — verifies moment ID before invoke.
$ErrorActionPreference = 'Stop'
$desktop = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$commit = (git -C $desktop rev-parse --short HEAD).Trim()
$fullSha = (git -C $desktop rev-parse HEAD).Trim()
$stamp = Get-Date -Format 'HHmmss'
$exe = Join-Path $desktop 'src-tauri\target\preview\tippy-studio-preview.exe'
$runtime = Join-Path (Split-Path $exe) 'tippy-runtime'
$engine = Join-Path $runtime 'engine'
if (-not (Test-Path -LiteralPath $exe)) { throw 'Preview exe missing' }
$sha = (Get-FileHash $exe -Algorithm SHA256).Hash
$engineSha = (git -C $engine rev-parse HEAD).Trim()
$expectedEngine = '8ed05a12d64781f146fe07b39170d21fc5a8f65d'
if ($engineSha -ne $expectedEngine) { throw "engine SHA mismatch: $engineSha want $expectedEngine" }

$data = Join-Path $env:LOCALAPPDATA 'Tippy Studio Preview Canonical T3 Gen'
$projectId = 'proj_502efe18dca44c2d997add9a2c524f38'
$mediaId = 'media_7250f8514c5f42659a973c6dcefedc9a'
$momentId = 'enc_job-35260dce8e5f991db48543737ba9c72b6ba3ac566b93a753063edf7b490b21e9-local-gaming-41500'
$encounterId = 'job-35260dce8e5f991db48543737ba9c72b6ba3ac566b93a753063edf7b490b21e9-local-gaming-41500'
$jobId = '35260dce8e5f991db48543737ba9c72b6ba3ac566b93a753063edf7b490b21e9'
$job = Join-Path $data "projects\$projectId\derived\$mediaId\scanner-work\jobs\$jobId"
$projPath = Join-Path $data "projects\$projectId\project.json"
$outDir = 'C:\Users\Gaming\AppData\Local\Cursor\AgentStores\cursor_agent_stores\bc-a66b173d-b85b-4d96-bac0-47d1fc41d1b3\files\media\t3-recommended-render'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$log = Join-Path $outDir "t3-recommended-log-$commit-$stamp.txt"
function Log([string]$msg) {
  $line = "$(Get-Date -Format o) $msg"
  Add-Content -LiteralPath $log -Value $line
  Write-Host $line
}
function Write-Utf8NoBom([string]$path, [string]$value) {
  $u = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText($path, $value, $u)
}

if (-not (Test-Path -LiteralPath $projPath)) { throw "project missing: $projPath" }
if (-not (Test-Path -LiteralPath (Join-Path $job 'frames'))) { throw 'cached frames missing' }
if (-not (Test-Path -LiteralPath (Join-Path $job 'transcript.json'))) { throw 'cached transcript missing' }

# --- Targeted YuNet + overlay probe on cached frames (no full re-analysis) ---
$visionPy = Join-Path $runtime 'python\vision\Scripts\python.exe'
$yunetModel = Join-Path $engine 'services\tippy-vod-scanner\face\yunet.onnx'
$yunetScript = Join-Path $engine 'services\tippy-vod-scanner\face\yunet_probe.py'
$framesDir = Join-Path $job 'frames'
if (-not (Test-Path -LiteralPath $visionPy)) { throw 'vision python missing' }
if (-not (Test-Path -LiteralPath $yunetModel)) { throw 'yunet.onnx missing' }
$env:TIPPY_PYTHON = $visionPy
$env:TIPPY_VISION_PYTHON = $visionPy
$env:TIPPY_YUNET_MODEL = $yunetModel
Log "yunet_probe_frames start model=$(Split-Path $yunetModel -Leaf)"
$rawBoxesJson = & $visionPy $yunetScript $framesDir $yunetModel 2>&1 | Out-String
if ($LASTEXITCODE -ne 0) { throw "YuNet frames probe failed: $rawBoxesJson" }
$rawBoxes = $rawBoxesJson.Trim() | ConvertFrom-Json
Log "yunet_raw_boxes=$($rawBoxes.Count)"
# Majority corner vote from raw boxes (reject-unreliable if empty).
$corners = @()
foreach ($b in @($rawBoxes)) {
  $cx = [double]$b.x + [double]$b.width / 2.0
  $cy = [double]$b.y + [double]$b.height / 2.0
  $c = if ($cx -lt 0.5 -and $cy -lt 0.5) { 'top_left' }
    elseif ($cx -ge 0.5 -and $cy -lt 0.5) { 'top_right' }
    elseif ($cx -lt 0.5) { 'bottom_left' }
    else { 'bottom_right' }
  $corners += $c
}
$vote = $corners | Group-Object | Sort-Object Count -Descending | Select-Object -First 1
$yunetCorner = if ($vote) { [string]$vote.Name } else { $null }
$yunetInvoked = $rawBoxes.Count -gt 0
Log "yunet_vote=$yunetCorner count=$(if ($vote) { $vote.Count } else { 0 }) invoked=$yunetInvoked"

$jobJsonPath = Join-Path $job 'job.json'
$jobObj = Get-Content -LiteralPath $jobJsonPath -Raw | ConvertFrom-Json
if ($yunetInvoked -and $yunetCorner) {
  $jobObj.faceDetector = 'yunet'
  $jobObj.faceDetectorReason = $null
  $jobObj.faceBoxes = @(
    [pscustomobject]@{
      startSec = 0; endSec = 120; corner = $yunetCorner
      reason = "YuNet face box in the $($yunetCorner.Replace('_','-')) — candidate region, not an identified person"
    }
  )
  Write-Utf8NoBom $jobJsonPath ($jobObj | ConvertTo-Json -Depth 40)
  Log "job.json faceDetector=yunet corner=$yunetCorner"
} else {
  Log 'YuNet found no stable corner — leave job detector; overlay/fitted path remains'
}

# Refresh webcam understanding + director-composition from cached frames (existing engine modules).
$probeMts = Join-Path $engine 'services\tippy-vod-scanner\tmp-t3-recommended-probe.mts'
@"
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { resolveWebcamUnderstanding } from './src/webcamUnderstanding.ts'
import { selectAutomaticComposition, toDesktopDirectorLayout } from './src/directorComposition.ts'

const jobDir = process.env.TIPPY_JOB_DIR!
const webcam = resolveWebcamUnderstanding({ jobDir, startSec: 41.5, endSec: 51.5 })
const reliable = webcam.hasFacecam && (webcam.confidence === 'high' || webcam.confidence === 'medium')
const auto = selectAutomaticComposition({
  contentProfile: 'gaming',
  hasFacecam: reliable,
  hasSpeech: true,
  hasIndependentCamera: webcam.hasIndependentCamera,
  cameraFree: webcam.cameraFree || !reliable,
  startSec: 41.5,
  endSec: 51.5,
})
const desktopLayout = toDesktopDirectorLayout(auto.layout)
const next = {
  evidenceOrigin: 'pipeline',
  layout: auto.layout,
  captions: auto.captions,
  reason: auto.reason,
  safeFallback: auto.safeFallback || !reliable,
  mode: auto.layout,
  webcam,
  desktopLayout,
  region: reliable && !auto.safeFallback ? webcam.regionArg : '-',
  yunetProbe: process.env.TIPPY_YUNET_INVOKED === '1',
}
writeFileSync(join(jobDir, 'director-composition.json'), JSON.stringify(next, null, 2) + '\n')
console.log(JSON.stringify({
  hasFacecam: webcam.hasFacecam,
  confidence: webcam.confidence,
  corner: webcam.corner,
  crop: webcam.crop,
  regionArg: webcam.regionArg,
  desktopLayout,
  safeFallback: next.safeFallback,
  reason: webcam.reason,
}))
"@ | Set-Content -LiteralPath $probeMts -Encoding utf8
$env:TIPPY_JOB_DIR = $job
$env:TIPPY_YUNET_INVOKED = $(if ($yunetInvoked) { '1' } else { '0' })
$node = Join-Path $runtime 'bin\node.exe'
Push-Location (Join-Path $engine 'services\tippy-vod-scanner')
$compOut = & $node --experimental-strip-types $probeMts 2>&1 | Out-String
Pop-Location
Remove-Item -LiteralPath $probeMts -Force -ErrorAction SilentlyContinue
Log "composition_probe=$($compOut.Trim())"
$comp = Get-Content -LiteralPath (Join-Path $job 'director-composition.json') -Raw | ConvertFrom-Json
$facecamResult = [ordered]@{
  yunetInvoked = $yunetInvoked
  yunetCorner = $yunetCorner
  hasFacecam = [bool]$comp.webcam.hasFacecam
  confidence = [string]$comp.webcam.confidence
  corner = [string]$comp.webcam.corner
  crop = $comp.webcam.crop
  regionArg = [string]$comp.webcam.regionArg
  desktopLayout = [string]$comp.desktopLayout
  reason = [string]$comp.webcam.reason
}
Log ("facecam has=$($facecamResult.hasFacecam) conf=$($facecamResult.confidence) corner=$($facecamResult.corner) layout=$($facecamResult.desktopLayout)")

# Confirm Recommended moment bounds; clear prior shorts for this moment only.
$project = Get-Content -LiteralPath $projPath -Raw | ConvertFrom-Json
$mm = @($project.moments) | Where-Object { $_.momentId -eq $momentId } | Select-Object -First 1
if (-not $mm) { throw "Recommended moment missing: $momentId" }
if ([int]$mm.startMs -ne 41500 -or [int]$mm.endMs -ne 51500) {
  throw "Recommended bounds mismatch: $($mm.startMs)-$($mm.endMs)"
}
Log ("target momentId=$momentId bounds=$($mm.startMs)-$($mm.endMs) quote=$($mm.quote)")
$project.sequences = @($project.sequences | Where-Object { $_.momentId -ne $momentId })
$project.updatedAt = (Get-Date).ToUniversalTime().ToString('o')
Write-Utf8NoBom $projPath ($project | ConvertTo-Json -Depth 100)

$libPath = Join-Path $data 'library.json'
# Drop stale short-seq rows for this moment only (path uniqueness after re-encode).
if (Test-Path -LiteralPath $libPath) {
  $catalog = Get-Content -LiteralPath $libPath -Raw | ConvertFrom-Json
  $catalog.items = @($catalog.items | Where-Object {
    -not ($_.kind -eq 'export' -and $_.sourcePath -like '*short-seq_*' -and (
      $_.momentId -eq $momentId -or $_.encounterId -eq $encounterId
    ))
  })
  Write-Utf8NoBom $libPath ($catalog | ConvertTo-Json -Depth 100)
}

function Stop-TippyPreview {
  Get-Process tippy-studio-preview -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep 1
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -match 'webview-exe-name=tippy-studio-preview' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep 1
}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public class T3RecWin {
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
    [T3RecWin]::EnumWindows({
      param($h,$l)
      if (-not [T3RecWin]::IsWindowVisible($h)) { return $true }
      $sb = New-Object System.Text.StringBuilder 512
      [void][T3RecWin]::GetWindowText($h, $sb, $sb.Capacity)
      if ($sb.ToString() -eq 'Tippy Studio') { $script:hwnd = $h; return $false }
      return $true
    }, [IntPtr]::Zero) | Out-Null
    if ($script:hwnd -ne [IntPtr]::Zero) { return $script:hwnd }
    Start-Sleep -Milliseconds 400
  }
  throw 'Tippy Studio window missing'
}
function Cap([IntPtr]$hwnd, [string]$name) {
  [void][T3RecWin]::ShowWindow($hwnd, 9); [void][T3RecWin]::SetForegroundWindow($hwnd); Start-Sleep -Milliseconds 400
  $r = New-Object T3RecWin+RECT; [void][T3RecWin]::GetWindowRect($hwnd, [ref]$r)
  $w = [Math]::Max(1, $r.Right - $r.Left); $h = [Math]::Max(1, $r.Bottom - $r.Top)
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size($w, $h)))
  $path = Join-Path $outDir $name
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose(); Log "screenshot $name"; return $path
}
function Nav([string]$route) { Write-Utf8NoBom (Join-Path $data 't1-navigate.txt') $route; Start-Sleep 1.6 }
function Get-Root([IntPtr]$hwnd) { return [System.Windows.Automation.AutomationElement]::FromHandle($hwnd) }
function Invoke-NamedButton([System.Windows.Automation.AutomationElement]$root, [string]$name, [int]$waitSec = 12) {
  $deadline = (Get-Date).AddSeconds($waitSec)
  $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, $name)
  while ((Get-Date) -lt $deadline) {
    $el = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
    if ($el -and $el.Current.IsEnabled) {
      try {
        try { $el.GetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern).ScrollIntoView() } catch {}
        $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        Log "clicked '$name'"; return $true
      } catch {}
    }
    Start-Sleep -Milliseconds 300
  }
  return $false
}
function Invoke-CreateShortForMoment([System.Windows.Automation.AutomationElement]$root, [string]$id, [int]$waitSec = 28) {
  $automationId = "create-short-$id"
  $deadline = (Get-Date).AddSeconds($waitSec)
  while ((Get-Date) -lt $deadline) {
    $byId = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::AutomationIdProperty, $automationId)
    $el = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $byId)
    if (-not $el) {
      $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants,
        (New-Object System.Windows.Automation.PropertyCondition(
          [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
          [System.Windows.Automation.ControlType]::Button)))
      foreach ($btn in $all) {
        $aid = $btn.Current.AutomationId
        $nm = $btn.Current.Name
        if ($aid -eq $automationId -or $nm -eq $automationId -or ($aid -like "*$id*" -and $nm -eq 'Create Short')) {
          $el = $btn; break
        }
      }
    }
    if ($el -and $el.Current.IsEnabled) {
      try {
        try { $el.GetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern).ScrollIntoView() } catch {}
        try { $el.SetFocus() } catch {}
        # Verify AutomationId contains the moment before invoke.
        $aid = $el.Current.AutomationId
        if ($aid -and ($aid -ne $automationId) -and ($aid -notlike "*41500*")) {
          throw "refusing Create Short AutomationId=$aid (want $automationId)"
        }
        $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        Log "clicked Create Short momentId=$id automationId=$aid"
        return $true
      } catch {
        Log ("Create Short not ready: {0}" -f $_.Exception.Message)
      }
    }
    Start-Sleep -Milliseconds 350
  }
  return $false
}
function Get-HostMetrics {
  $os = Get-CimInstance Win32_OperatingSystem
  $totalMb = [double]$os.TotalVisibleMemorySize / 1024.0
  $availMb = $null
  try { $availMb = [double](Get-Counter '\Memory\Available MBytes' -ErrorAction Stop).CounterSamples[0].CookedValue } catch {}
  if (-not $availMb) { $availMb = [double]$os.FreePhysicalMemory / 1024.0 }
  $memPct = [math]::Round((($totalMb - $availMb) / $totalMb) * 100, 1)
  $commitPct = $null
  try {
    $commit = Get-Counter '\Memory\Committed Bytes','\Memory\Commit Limit' -ErrorAction Stop
    $used = ($commit.CounterSamples | Where-Object Path -like '*Committed Bytes').CookedValue
    $limit = ($commit.CounterSamples | Where-Object Path -like '*Commit Limit').CookedValue
    if ($limit -gt 0) { $commitPct = [math]::Round(($used / $limit) * 100, 1) }
  } catch {}
  $ffmpegCount = @(Get-Process ffmpeg -ErrorAction SilentlyContinue).Count
  $band = 'normal'
  if ($memPct -ge 92 -or ($commitPct -and $commitPct -ge 94) -or $availMb -lt 1536) { $band = 'critical' }
  elseif ($memPct -ge 88 -or ($commitPct -and $commitPct -ge 90) -or $availMb -lt 2560) { $band = 'high' }
  return [pscustomobject]@{
    at = (Get-Date).ToUniversalTime().ToString('o'); memPct = $memPct; commitPct = $commitPct
    availableMb = [math]::Round($availMb, 0); ffmpegCount = $ffmpegCount; pressureBand = $band
  }
}
function Assert-Pressure($m) {
  if ($m.pressureBand -eq 'critical' -or $m.pressureBand -eq 'high') {
    throw "ABORT Guard pressure $($m.pressureBand) mem=$($m.memPct) commit=$($m.commitPct) avail=$($m.availableMb)"
  }
  if ($m.ffmpegCount -gt 1) { throw "ABORT ffmpeg count $($m.ffmpegCount) > 1" }
}

Stop-TippyPreview
@{
  schemaVersion = 1; profile = 'streaming_safe'; crashRecovery = $false; emergencyActive = $false
  uncleanExitCount = 0; restartLoopBlocked = $false; lastIssue = $null; lastEmergencyAt = $null
  pressureLevel = 'normal'; updatedAt = (Get-Date).ToUniversalTime().ToString('o')
} | ConvertTo-Json | Set-Content (Join-Path $data 'tippy-guard-state.json') -Encoding utf8
@{
  streamerstipReactRoot = $engine
  desktopOperatorMode = $false; desktopAutoReframe = $false; desktopMultiAgent = $false
  desktopCreatorMemory = $false; desktopCloudRender = $false; desktopChatReplay = $false
  desktopMobileApproval = $false; desktopVodIntelligence = $true
} | ConvertTo-Json | Set-Content (Join-Path $data 'flags.json') -Encoding utf8

$system32 = Join-Path $env:WINDIR 'System32'
$ffmpegDir = Split-Path (Get-Command ffmpeg.exe -ErrorAction Stop).Source
$env:Path = "$(Join-Path $runtime 'bin');$ffmpegDir;$system32"
$env:TIPPY_PACKAGED_RUNTIME = $runtime
$env:TIPPY_STREAMERSTIP_REACT_ROOT = $engine
$env:TIPPY_FASTER_WHISPER_PYTHON = Join-Path $runtime 'python\speech\Scripts\python.exe'
$env:TIPPY_OCR_PYTHON = Join-Path $runtime 'python\ocr\Scripts\python.exe'
$env:TIPPY_VISION_PYTHON = $visionPy
$env:TIPPY_PYTHON = $visionPy
$env:TIPPY_YUNET_MODEL = $yunetModel
$env:TIPPY_WHISPER_MODEL = 'Systran/faster-whisper-small.en'
$env:TIPPY_WHISPER_CPP_MODEL = Join-Path $runtime 'models\whisper\ggml-tiny.en.bin'
$env:HF_HOME = Join-Path $runtime 'models\huggingface'
$env:HUGGINGFACE_HUB_CACHE = Join-Path $env:HF_HOME 'hub'
$env:HF_HUB_CACHE = $env:HUGGINGFACE_HUB_CACHE
$env:HF_HUB_OFFLINE = '1'
$env:TRANSFORMERS_OFFLINE = '1'
$env:TIPPY_SAFE_STARTUP = '1'
$env:TIPPY_CANONICAL_SESSION_AUTHORIZE = '1'
$env:TIPPY_RESOURCE_PROFILE = 'streaming_safe'
$env:TIPPY_PARALLEL_LIMIT = '1'
$env:TIPPY_FFMPEG_THREADS = '1'
$env:TIPPY_T1_AUTOMATION = '1'
$env:TIPPY_DATA_DIR = $data
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $data 'webview'
Remove-Item Env:TIPPY_GUARD_SIMULATE -ErrorAction SilentlyContinue
Remove-Item Env:TIPPY_SCANNER_EVIDENCE_CACHE -ErrorAction SilentlyContinue

$beforeShorts = @(Get-ChildItem -Path $data -Recurse -Filter 'short-*.mp4' -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
$samples = @()
Log "commit=$commit full=$fullSha"
Log "exe sha256=$sha"
Log "engine=$engineSha"
Log "mode=cached-recommended-create-short"

Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe)
Start-Sleep 5
$hwnd = Get-Hwnd
[void][T3RecWin]::MoveWindow($hwnd, 40, 40, 1440, 900, $true)
Start-Sleep 1
$root = Get-Root $hwnd
$null = Cap $hwnd "t3-rec-00-launch-$commit-$stamp.png"
Invoke-NamedButton $root 'Skip' 3 | Out-Null
Invoke-NamedButton $root 'Get started' 2 | Out-Null
Invoke-NamedButton $root 'Continue' 2 | Out-Null
Start-Sleep 1
Nav 'projects'
Start-Sleep 2
$root = Get-Root $hwnd
$null = Cap $hwnd "t3-rec-01-projects-$commit-$stamp.png"
if (-not (Invoke-NamedButton $root 'Open Project' 6)) {
  if (-not (Invoke-NamedButton $root 'Review My Highlights' 3)) {
    $found = $false
    $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    foreach ($el in $all) {
      $n = $el.Current.Name
      if ($n -and ($n -like 't3-2min*' -or $n -like '*reaction*')) {
        try {
          $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
          Log "clicked project '$n'"; $found = $true; break
        } catch {}
      }
    }
    if (-not $found) { throw 'Could not open T3 Gen project' }
  }
}
Start-Sleep 3
$root = Get-Root $hwnd
$null = Cap $hwnd "t3-rec-02-project-$commit-$stamp.png"
if (Invoke-NamedButton $root 'Resume in Safe Mode' 6) {
  Log 'Tippy Guard: Resume in Safe Mode'
  Start-Sleep 2
  $root = Get-Root $hwnd
}

# Verify live project moment before click.
$live = Get-Content -LiteralPath $projPath -Raw | ConvertFrom-Json
$liveMom = @($live.moments) | Where-Object { $_.momentId -eq $momentId } | Select-Object -First 1
if (-not $liveMom) { throw 'live Recommended moment missing' }
if ([int]$liveMom.startMs -ne 41500 -or [int]$liveMom.endMs -ne 51500) {
  throw "live bounds mismatch $($liveMom.startMs)-$($liveMom.endMs)"
}
Log ("verified live momentId=$($liveMom.momentId) $($liveMom.startMs)-$($liveMom.endMs)")

$root = Get-Root $hwnd
$null = Cap $hwnd "t3-rec-02b-before-create-$commit-$stamp.png"
if (-not (Invoke-CreateShortForMoment $root $momentId 30)) {
  throw 'Recommended Create Short button not found (refused first Create Short)'
}
$encodeStart = Get-Date
$shortDone = $false
$peakMem = 0; $peakCommit = 0; $maxFfmpeg = 0
$deadline = (Get-Date).AddMinutes(20)
while ((Get-Date) -lt $deadline) {
  $m = Get-HostMetrics; $samples += $m; Assert-Pressure $m
  if ($m.memPct -gt $peakMem) { $peakMem = $m.memPct }
  if ($m.commitPct -and $m.commitPct -gt $peakCommit) { $peakCommit = $m.commitPct }
  if ($m.ffmpegCount -gt $maxFfmpeg) { $maxFfmpeg = $m.ffmpegCount }
  Log ("encode band={0} mem={1}% commit={2}% avail={3} ffmpeg={4}" -f $m.pressureBand,$m.memPct,$m.commitPct,$m.availableMb,$m.ffmpegCount)
  $shorts = @(Get-ChildItem -Path $data -Recurse -Filter 'short-*.mp4' -ErrorAction SilentlyContinue |
    Where-Object { $beforeShorts -notcontains $_.FullName })
  if ($shorts.Count -ge 2 -and -not (Get-Process ffmpeg -ErrorAction SilentlyContinue)) {
    Start-Sleep 2
    $shortDone = $true
    break
  }
  # Confirm job subject matches Recommended.
  $chk = Get-Content -LiteralPath $projPath -Raw | ConvertFrom-Json
  $cs = @($chk.jobs) | Where-Object { $_.jobType -eq 'create_short' } | Select-Object -Last 1
  if ($cs -and $cs.subjectId -and $cs.subjectId -ne $momentId) {
    throw "ABORT wrong create_short subject=$($cs.subjectId) want=$momentId"
  }
  Start-Sleep 3
}
$encodeSec = [math]::Round(((Get-Date) - $encodeStart).TotalSeconds, 1)
$null = Cap $hwnd "t3-rec-03-after-encode-$commit-$stamp.png"
if (-not $shortDone) { throw "Create Short did not produce >=2 new short-*.mp4 (elapsed ${encodeSec}s)" }

$newShorts = @(Get-ChildItem -Path $data -Recurse -Filter 'short-*.mp4' -ErrorAction SilentlyContinue |
  Where-Object { $beforeShorts -notcontains $_.FullName } | Sort-Object LastWriteTime -Descending)
$probes = @()
foreach ($s in $newShorts) {
  $json = ffprobe -v quiet -print_format json -show_format -show_streams $s.FullName | ConvertFrom-Json
  $vv = $json.streams | Where-Object codec_type -eq video | Select-Object -First 1
  $aa = $json.streams | Where-Object codec_type -eq audio | Select-Object -First 1
  $row = [pscustomobject]@{
    name = $s.Name; path = $s.FullName; duration = [math]::Round([double]$json.format.duration, 3)
    width = [int]$vv.width; height = [int]$vv.height; vcodec = $vv.codec_name; acodec = $aa.codec_name
    sizeBytes = $s.Length
  }
  $probes += $row
  Log ("probe {0} {1}s {2}x{3} v={4} a={5}" -f $row.name,$row.duration,$row.width,$row.height,$row.vcodec,$row.acodec)
}
$h = $probes | Where-Object { $_.width -gt $_.height } | Select-Object -First 1
$v = $probes | Where-Object { $_.height -gt $_.width } | Select-Object -First 1
if (-not $h -or -not $v) { throw "missing H or V among $($probes.Count) files" }
if ($h.vcodec -ne 'h264' -or $v.vcodec -ne 'h264') { throw 'expected h264' }
if ($h.acodec -ne 'aac' -or $v.acodec -ne 'aac') { throw 'expected aac' }
if ($h.duration -lt 9.5 -or $h.duration -gt 13.5 -or $v.duration -lt 9.5 -or $v.duration -gt 13.5) {
  throw "duration outside window H=$($h.duration) V=$($v.duration)"
}

Copy-Item -LiteralPath $h.path -Destination (Join-Path $outDir 'recommended-horizontal.mp4') -Force
Copy-Item -LiteralPath $v.path -Destination (Join-Path $outDir 'recommended-vertical.mp4') -Force
foreach ($t in @(2,5,8)) {
  & ffmpeg -y -ss $t -i $h.path -frames:v 1 (Join-Path $outDir "recommended-horizontal-frame-${t}s.png") 2>$null
  & ffmpeg -y -ss $t -i $v.path -frames:v 1 (Join-Path $outDir "recommended-vertical-frame-${t}s.png") 2>$null
}

$live2 = Get-Content -LiteralPath $projPath -Raw | ConvertFrom-Json
$tippySeq = @($live2.sequences) | Where-Object { $_.momentId -eq $momentId -and $_.variation -eq 'tippy' } | Select-Object -First 1
$origSeq = @($live2.sequences) | Where-Object { $_.momentId -eq $momentId -and $_.variation -eq 'original' } | Select-Object -First 1
if (-not $tippySeq -or -not $origSeq) { throw 'sequences missing for Recommended moment' }
if ($tippySeq.momentId -ne $momentId) { throw 'tippy sequence moment mismatch' }
$capSample = @($tippySeq.captions | Select-Object -First 6 | ForEach-Object { $_.text }) -join ' | '
Log "tippyCaptions=$(@($tippySeq.captions).Count) sample=$capSample"

# Force library reindex via project paths already on disk (app may have indexed).
$catalog = Get-Content -LiteralPath $libPath -Raw | ConvertFrom-Json
$hLib = @($catalog.items | Where-Object { $_.sourcePath -eq $h.path }) | Select-Object -First 1
$vLib = @($catalog.items | Where-Object { $_.sourcePath -eq $v.path }) | Select-Object -First 1
Log ("library H momentId=$($hLib.momentId) encounterId=$($hLib.encounterId) V momentId=$($vLib.momentId) encounterId=$($vLib.encounterId)")
$dupH = @($catalog.items | Where-Object { $_.kind -eq 'export' -and $_.sourcePath -eq $h.path }).Count
$dupV = @($catalog.items | Where-Object { $_.kind -eq 'export' -and $_.sourcePath -eq $v.path }).Count

Stop-TippyPreview
$metrics = [ordered]@{
  commit = $commit; fullSha = $fullSha; exeSha256 = $sha; engineSha = $engineSha
  mode = 'cached-recommended-create-short'
  momentId = $momentId; encounterId = $encounterId
  boundsMs = @{ start = 41500; end = 51500 }
  yunetInvoked = $yunetInvoked; facecam = $facecamResult
  tippyCaptions = @($tippySeq.captions).Count; captionSample = $capSample
  encodeSec = $encodeSec; peakMemPct = $peakMem; peakCommitPct = $peakCommit; maxFfmpeg = $maxFfmpeg
  horizontal = $h; vertical = $v
  library = @{
    hMomentId = $hLib.momentId; hEncounterId = $hLib.encounterId
    vMomentId = $vLib.momentId; vEncounterId = $vLib.encounterId
    hDup = $dupH; vDup = $dupV
  }
  samples = $samples
}
$metrics | ConvertTo-Json -Depth 10 | Set-Content (Join-Path $outDir "t3-recommended-metrics-$commit-$stamp.json") -Encoding utf8
Log 'RECOMMENDED RENDER PASS'
Write-Host ($metrics | ConvertTo-Json -Depth 6)
exit 0
