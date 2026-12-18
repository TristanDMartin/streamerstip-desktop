# ONE-SHOT: cached-evidence Create Short only. No Browse/import/Whisper/OCR/SigLIP/Qwen.
# Rematerializes first Recommended to editorial full 6.5-16.5 + transcript from scanner cache,
# then drives Preview Create Short under Guard Streaming Safe.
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

$data = Join-Path $env:LOCALAPPDATA 'Tippy Studio Preview Canonical T3'
$projectId = 'proj_ce7240aa67b749f8a0aefc2eee1fdc0a'
$mediaId = 'media_a139cc951b1844218cc0c6656d22820f'
$momentId = 'enc_job-cd12eba9903e3d162bd40b2cc2dca56c8e5be032bbd8e76b0e026755398f0b45-local-gaming-6500'
$job = Join-Path $data "projects\$projectId\derived\$mediaId\scanner-work\jobs\cd12eba9903e3d162bd40b2cc2dca56c8e5be032bbd8e76b0e026755398f0b45"
$projPath = Join-Path $data "projects\$projectId\project.json"
$outDir = 'C:\Users\Gaming\AppData\Local\Cursor\AgentStores\cursor_agent_stores\bc-a66b173d-b85b-4d96-bac0-47d1fc41d1b3\files\media\t3-render-v2'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$log = Join-Path $outDir "t3-render-log-$commit-$stamp.txt"
function Log([string]$msg) {
  $line = "$(Get-Date -Format o) $msg"
  Add-Content -LiteralPath $log -Value $line
  Write-Host $line
}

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

if (-not (Test-Path -LiteralPath $projPath)) { throw "project missing: $projPath" }
if (-not (Test-Path -LiteralPath (Join-Path $job 'library-rows.json'))) { throw 'cached library-rows missing' }
if (-not (Test-Path -LiteralPath (Join-Path $job 'transcript.json'))) { throw 'cached transcript missing' }

$lib = Get-Content -LiteralPath (Join-Path $job 'library-rows.json') -Raw | ConvertFrom-Json
$transcript = Get-Content -LiteralPath (Join-Path $job 'transcript.json') -Raw | ConvertFrom-Json
$row = @($lib.rows) | Where-Object { $_.id -like '*6500' -and $_.outcome -eq 'recommended' } | Select-Object -First 1
if (-not $row) { throw 'first Recommended local-gaming-6500 missing in cache' }
$bounds = Select-Bounds $row
if ([math]::Abs(($bounds.end - $bounds.start) - 10.0) -gt 0.05) {
  throw "unexpected remapped duration $($bounds.end - $bounds.start); want 10s"
}
$passages = @($transcript.passages)
$words = @($transcript.sourceWords)
$overlap = @($passages | Where-Object { $_.endSec -gt $bounds.start -and $_.startSec -lt $bounds.end })
if ($overlap.Count -lt 4) { throw "expected >=4 overlapping passages, got $($overlap.Count)" }
if ($words.Count -lt 10) { throw "sourceWords too small: $($words.Count)" }

$segments = foreach ($passage in $passages) {
  $text = [string]$passage.text
  if ([string]::IsNullOrWhiteSpace($text)) { continue }
  $startMs = [uint64]([math]::Round([double]$passage.startSec * 1000))
  $endMs = [uint64]([math]::Round([double]$passage.endSec * 1000))
  if ($endMs -le $startMs) { continue }
  $segWords = @()
  foreach ($w in $words) {
    $wStart = [double]$w.startSec
    $wEnd = [double]$w.endSec
    $wText = if ($w.word) { [string]$w.word } else { [string]$w.text }
    if ([string]::IsNullOrWhiteSpace($wText)) { continue }
    if ($wEnd -lt ([double]$passage.startSec - 0.05) -or $wStart -gt ([double]$passage.endSec + 0.05)) { continue }
    $segWords += [pscustomobject]@{
      startMs = [uint64]([math]::Round($wStart * 1000))
      endMs = [uint64]([math]::Round($wEnd * 1000))
      text = $wText.Trim()
    }
  }
  [pscustomobject]@{
    segmentId = "seg_$([guid]::NewGuid().ToString('N').Substring(0,12))"
    startMs = $startMs
    endMs = $endMs
    text = $text.Trim()
    words = $segWords
  }
}

$project = Get-Content -LiteralPath $projPath -Raw | ConvertFrom-Json
$startMs = [uint64]([math]::Round($bounds.start * 1000))
$endMs = [uint64]([math]::Round($bounds.end * 1000))
$found = $false
foreach ($m in @($project.moments)) {
  if ($m.momentId -eq $momentId) {
    $m.startMs = $startMs
    $m.endMs = $endMs
    $m.usableMs = $endMs - $startMs
    $found = $true
  }
}
if (-not $found) { throw "moment $momentId not in project" }
$project.transcript.mediaId = $mediaId
$project.transcript.segments = @($segments)
# Drop stale short sequences for this moment so Create Short drafts fresh 10s clips.
$project.sequences = @($project.sequences | Where-Object { $_.momentId -ne $momentId })
$project.exports = @($project.exports | Where-Object {
  $_.path -notmatch 'short-seq_640cb354fe024a6499b3e6ddcffe1d3e' -and
  $_.path -notmatch 'short-seq_ac581dea91344eb29fdfdf43df6d7a69'
})
$project.updatedAt = (Get-Date).ToUniversalTime().ToString('o')
$utf8 = New-Object System.Text.UTF8Encoding $false
[System.IO.File]::WriteAllText($projPath, ($project | ConvertTo-Json -Depth 100), $utf8)
Log "rematerialized moment $momentId pick=$($bounds.pick) ${startMs}-${endMs}ms passages=$($overlap.Count) transcriptSegments=$(@($segments).Count)"

# Remove prior short mp4s for this moment so encode detection is clean.
Get-ChildItem -Path (Join-Path $data "projects\$projectId\derived\$mediaId") -Filter 'short-*.mp4' -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -match '640cb354|ac581dea' } |
  Remove-Item -Force -ErrorAction SilentlyContinue

# Drop stale library export rows for those old shorts (path-unique; avoid confusing the founder).
$libPath = Join-Path $data 'library.json'
if (Test-Path -LiteralPath $libPath) {
  $catalog = Get-Content -LiteralPath $libPath -Raw | ConvertFrom-Json
  $catalog.items = @($catalog.items | Where-Object {
    $_.sourcePath -notmatch 'short-seq_640cb354fe024a6499b3e6ddcffe1d3e' -and
    $_.sourcePath -notmatch 'short-seq_ac581dea91344eb29fdfdf43df6d7a69'
  })
  [System.IO.File]::WriteAllText($libPath, ($catalog | ConvertTo-Json -Depth 100), $utf8)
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
public class T3RWin {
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
    [T3RWin]::EnumWindows({
      param($h,$l)
      if (-not [T3RWin]::IsWindowVisible($h)) { return $true }
      $sb = New-Object System.Text.StringBuilder 512
      [void][T3RWin]::GetWindowText($h, $sb, $sb.Capacity)
      if ($sb.ToString() -eq 'Tippy Studio') { $script:hwnd = $h; return $false }
      return $true
    }, [IntPtr]::Zero) | Out-Null
    if ($script:hwnd -ne [IntPtr]::Zero) { return $script:hwnd }
    Start-Sleep -Milliseconds 400
  }
  throw 'Tippy Studio window missing'
}
function Cap([IntPtr]$hwnd, [string]$name) {
  [void][T3RWin]::ShowWindow($hwnd, 9); [void][T3RWin]::SetForegroundWindow($hwnd); Start-Sleep -Milliseconds 400
  $r = New-Object T3RWin+RECT; [void][T3RWin]::GetWindowRect($hwnd, [ref]$r)
  $w = [Math]::Max(1, $r.Right - $r.Left); $h = [Math]::Max(1, $r.Bottom - $r.Top)
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size($w, $h)))
  $path = Join-Path $outDir $name
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose(); Log "screenshot $name"; return $path
}
function Write-Utf8NoBom([string]$path, [string]$value) {
  $u = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText($path, $value, $u)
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
        # Moments / Create Short often sit below the fold in Project view.
        try {
          $scroll = $el.GetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern)
          $scroll.ScrollIntoView()
        } catch {}
        try { $el.SetFocus() } catch {}
        $invoke = $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
        $invoke.Invoke(); Log "clicked '$name'"; return $true
      } catch {
        Log ("click '$name' not ready: {0}" -f $_.Exception.Message)
      }
    }
    Start-Sleep -Milliseconds 300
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
  $appMb = 0
  Get-Process tippy-studio-preview -ErrorAction SilentlyContinue | ForEach-Object { $appMb += $_.WorkingSet64 / 1MB }
  $band = 'normal'
  if ($memPct -ge 92 -or ($commitPct -and $commitPct -ge 94) -or $availMb -lt 1536) { $band = 'critical' }
  elseif ($memPct -ge 88 -or ($commitPct -and $commitPct -ge 90) -or $availMb -lt 2560) { $band = 'high' }
  return [pscustomobject]@{
    at = (Get-Date).ToUniversalTime().ToString('o'); memPct = $memPct; commitPct = $commitPct
    availableMb = [math]::Round($availMb, 0); ffmpegCount = $ffmpegCount; appMb = [math]::Round($appMb, 0); pressureBand = $band
  }
}
function Assert-Pressure($m) {
  if ($m.pressureBand -eq 'critical' -or $m.pressureBand -eq 'high') {
    throw "ABORT Guard pressure $($m.pressureBand) mem=$($m.memPct) commit=$($m.commitPct) avail=$($m.availableMb)"
  }
  if ($m.ffmpegCount -gt 1) { throw "ABORT ffmpeg count $($m.ffmpegCount) > 1" }
}

Stop-TippyPreview
# Keep existing project/cache; refresh guard + flags only.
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
$env:TIPPY_VISION_PYTHON = Join-Path $runtime 'python\vision\Scripts\python.exe'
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
Remove-Item Env:TIPPY_ALLOW_AUTOMATION_RESTART -ErrorAction SilentlyContinue

# Clear crash-recovery popup while keeping Streaming Safe profile (Create Short path).
$guardPath = Join-Path $data 'tippy-guard-state.json'
if (Test-Path -LiteralPath $guardPath) {
  try {
    $guard = Get-Content -LiteralPath $guardPath -Raw | ConvertFrom-Json
    $guard.crashRecovery = $false
    $guard.emergencyActive = $false
    $guard.uncleanExitCount = 0
    $guard.lastIssue = $null
    $guard.profile = 'streaming_safe'
    $guard.updatedAt = (Get-Date).ToUniversalTime().ToString('o')
    ($guard | ConvertTo-Json -Depth 6) | Set-Content -LiteralPath $guardPath -Encoding utf8
    Log 'cleared tippy-guard crashRecovery; profile=streaming_safe'
  } catch {
    Log ("guard state clear skipped: {0}" -f $_.Exception.Message)
  }
}

Get-Process tippy-studio-preview -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep 2

$beforeShorts = @(Get-ChildItem -Path $data -Recurse -Filter 'short-*.mp4' -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
$samples = @()
Log "commit=$commit full=$fullSha"
Log "exe sha256=$sha"
Log "engine=$engine sha=$engineSha"
Log "mode=cached-create-short-only no-rediscovery"
Log "data=$data"

Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe)
Start-Sleep 5
$hwnd = Get-Hwnd
[void][T3RWin]::MoveWindow($hwnd, 40, 40, 1440, 900, $true)
Start-Sleep 1
$root = Get-Root $hwnd
$null = Cap $hwnd "t3-render-00-launch-$commit-$stamp.png"
Invoke-NamedButton $root 'Skip' 3 | Out-Null
Invoke-NamedButton $root 'Get started' 2 | Out-Null
Invoke-NamedButton $root 'Continue' 2 | Out-Null
Start-Sleep 1
Nav 'projects'
Start-Sleep 2
$root = Get-Root $hwnd
$null = Cap $hwnd "t3-render-01-projects-$commit-$stamp.png"
# Open the existing project card if present.
# Open a project in the editor: write project id to $data\t1-open-project.txt (requires TIPPY_T1_AUTOMATION=1).
if (-not (Invoke-NamedButton $root 'Open Project' 6)) {
  if (-not (Invoke-NamedButton $root 'Review My Highlights' 3)) {
    if (-not (Invoke-NamedButton $root 't3-2min-gameplay-commentary' 8)) {
      Log 'project row click failed — trying partial name match via InvokePattern search'
      $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, 't3-2min-gameplay-com')
      # Name may be truncated in UI; fall back to Contains via tree walk.
      $found = $false
      $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
      $node = $walker.GetFirstChild($root)
      $deadline = (Get-Date).AddSeconds(8)
      while ($node -and (Get-Date) -lt $deadline) {
        $n = $node.Current.Name
        if ($n -and $n -like 't3-2min-gameplay*') {
          try {
            $invoke = $node.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
            $invoke.Invoke(); Log "clicked project row '$n'"; $found = $true; break
          } catch {
            try {
              $sel = $node.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern)
              $sel.Select(); Log "selected project row '$n'"; $found = $true; break
            } catch {}
          }
        }
        $node = $walker.GetNextSibling($node)
        if (-not $node) {
          # breadth: walk descendants via FindAll is expensive; restart from root children only once
          break
        }
      }
      if (-not $found) {
        # Deep search for name prefix
        $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
        foreach ($el in $all) {
          $n = $el.Current.Name
          if ($n -and $n -like 't3-2min-gameplay*') {
            try {
              $invoke = $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
              $invoke.Invoke(); Log "clicked deep project '$n'"; $found = $true; break
            } catch {
              try {
                $el.SetFocus()
                [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
                Log "enter on project '$n'"; $found = $true; break
              } catch {}
            }
          }
        }
      }
      if (-not $found) { throw 'Could not open T3 project from projects list' }
    }
  }
}
Start-Sleep 3
$root = Get-Root $hwnd
$null = Cap $hwnd "t3-render-02-project-$commit-$stamp.png"

# Dismiss Tippy Guard protective-pause modal so Create Short is reachable (Streaming Safe).
if (Invoke-NamedButton $root 'Resume in Safe Mode' 6) {
  Log 'Tippy Guard: Resume in Safe Mode'
  Start-Sleep 2
  $root = Get-Root $hwnd
  $null = Cap $hwnd "t3-render-02b-guard-safe-$commit-$stamp.png"
} elseif (Invoke-NamedButton $root 'Keep Paused' 2) {
  Log 'Tippy Guard: Keep Paused (Safe Mode button missing)'
  Start-Sleep 1
  $root = Get-Root $hwnd
}

# Confirm rematerialized moment before encode.
$live = Get-Content -LiteralPath $projPath -Raw | ConvertFrom-Json
$mm = @($live.moments) | Where-Object { $_.momentId -eq $momentId } | Select-Object -First 1
Log ("live moment {0}-{1}ms usable={2} transcriptSegs={3}" -f $mm.startMs,$mm.endMs,$mm.usableMs,@($live.transcript.segments).Count)
if ($mm.endMs - $mm.startMs -ne 10000) { throw "live moment not 10s: $($mm.startMs)-$($mm.endMs)" }

$root = Get-Root $hwnd
$null = Cap $hwnd "t3-render-02c-project-$commit-$stamp.png"
if (-not (Invoke-NamedButton $root 'Create Short' 24)) {
  # Project may still be on list — one more open attempt then Create Short.
  if (Invoke-NamedButton $root 't3-2min-gameplay-commentary' 4) { Start-Sleep 2; $root = Get-Root $hwnd }
  if (-not (Invoke-NamedButton $root 'Create Short' 16)) { throw 'Create Short button not found' }
}
$encodeStart = Get-Date
Log 'Create Short clicked'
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
  Start-Sleep 3
}
$encodeSec = [math]::Round(((Get-Date) - $encodeStart).TotalSeconds, 1)
$null = Cap $hwnd "t3-render-03-after-encode-$commit-$stamp.png"
if (-not $shortDone) { throw "Create Short did not produce >=2 new short-*.mp4 (elapsed ${encodeSec}s)" }
Log "encode_complete_sec=$encodeSec peakMem=$peakMem peakCommit=$peakCommit maxFfmpeg=$maxFfmpeg"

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
if (-not $h -or -not $v) { throw "missing H or V probe among $($probes.Count) files" }
if ($h.vcodec -ne 'h264' -or $v.vcodec -ne 'h264') { throw 'expected h264' }
if ($h.acodec -ne 'aac' -or $v.acodec -ne 'aac') { throw 'expected aac' }
# Thought-end extension may lengthen past the 10s editorial span (max +3s).
if ($h.duration -lt 9.5 -or $h.duration -gt 13.5 -or $v.duration -lt 9.5 -or $v.duration -gt 13.5) {
  throw "duration outside thought-end window H=$($h.duration) V=$($v.duration) (expect 9.5-13.5s)"
}
if ([math]::Abs($h.duration - $v.duration) -gt 0.15) {
  throw "H/V duration mismatch H=$($h.duration) V=$($v.duration)"
}
Log ("duration_ok thought-end H={0}s V={1}s" -f $h.duration, $v.duration)

# Frame extracts for burn-in / composition spot-check
$hFrame = Join-Path $outDir 't3-render-horizontal-frame-3s.png'
$vFrame = Join-Path $outDir 't3-render-vertical-frame-3s.png'
$hFrame2 = Join-Path $outDir 't3-render-horizontal-frame-8s.png'
$vFrame2 = Join-Path $outDir 't3-render-vertical-frame-8s.png'
& ffmpeg -y -ss 3 -i $h.path -frames:v 1 $hFrame 2>$null
& ffmpeg -y -ss 3 -i $v.path -frames:v 1 $vFrame 2>$null
& ffmpeg -y -ss 8 -i $h.path -frames:v 1 $hFrame2 2>$null
& ffmpeg -y -ss 8 -i $v.path -frames:v 1 $vFrame2 2>$null
Copy-Item -LiteralPath $h.path -Destination (Join-Path $outDir 't3-render-horizontal.mp4') -Force
Copy-Item -LiteralPath $v.path -Destination (Join-Path $outDir 't3-render-vertical.mp4') -Force

# Immediate playback check: no prepare-playback sidecar / proxy required
$live2 = Get-Content -LiteralPath $projPath -Raw | ConvertFrom-Json
$tippySeq = @($live2.sequences) | Where-Object { $_.momentId -eq $momentId -and $_.variation -eq 'tippy' } | Select-Object -First 1
$origSeq = @($live2.sequences) | Where-Object { $_.momentId -eq $momentId -and $_.variation -eq 'original' } | Select-Object -First 1
$capCount = @($tippySeq.captions).Count
Log "tippyCaptions=$capCount originalCaptions=$(@($origSeq.captions).Count) tippyPreview=$($tippySeq.previewPath)"

$catalog = Get-Content -LiteralPath $libPath -Raw | ConvertFrom-Json
$exportItems = @($catalog.items | Where-Object {
  $_.kind -eq 'export' -and (
    $_.sourcePath -eq $h.path -or $_.sourcePath -eq $v.path -or
    $_.sourcePath -eq (Join-Path $outDir 't3-render-horizontal.mp4')
  )
})
# Match by basename too
$exportItems = @($catalog.items | Where-Object {
  $_.kind -eq 'export' -and (
    $_.sourcePath -eq $h.path -or $_.sourcePath -eq $v.path
  )
})
$hLib = $exportItems | Where-Object { $_.sourcePath -eq $h.path } | Select-Object -First 1
$vLib = $exportItems | Where-Object { $_.sourcePath -eq $v.path } | Select-Object -First 1
Log ("library H registered=$([bool]$hLib) durMs=$($hLib.durationMs) V registered=$([bool]$vLib) durMs=$($vLib.durationMs)")
$dupH = @($catalog.items | Where-Object { $_.kind -eq 'export' -and $_.sourcePath -eq $h.path }).Count
$dupV = @($catalog.items | Where-Object { $_.kind -eq 'export' -and $_.sourcePath -eq $v.path }).Count

Stop-TippyPreview
Start-Sleep 2
$ffmpegAfter = @(Get-Process ffmpeg -ErrorAction SilentlyContinue).Count
$pyAfter = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -match 'python' -and $_.CommandLine -match 'tippy-runtime|tippy-vod' }).Count
$nodeAfter = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -match 'node' -and $_.CommandLine -match 'tippy-vod-scanner|desktopDirector' }).Count
Log "cleanup ffmpeg=$ffmpegAfter tippyPython=$pyAfter tippyNode=$nodeAfter"

$metrics = [ordered]@{
  commit = $commit; fullSha = $fullSha; exeSha256 = $sha; engineSha = $engineSha
  mode = 'cached-create-short-only'
  boundsPick = $bounds.pick; startSec = $bounds.start; endSec = $bounds.end
  captionPassages = $overlap.Count; tippyCaptions = $capCount
  encodeSec = $encodeSec; peakMemPct = $peakMem; peakCommitPct = $peakCommit; maxFfmpeg = $maxFfmpeg
  horizontal = $h; vertical = $v
  library = @{ hRegistered = [bool]$hLib; vRegistered = [bool]$vLib; hDup = $dupH; vDup = $dupV; hDurMs = $hLib.durationMs; vDurMs = $vLib.durationMs }
  cleanup = @{ ffmpeg = $ffmpegAfter; tippyPython = $pyAfter; tippyNode = $nodeAfter }
  samples = $samples
  outHorizontal = (Join-Path $outDir 't3-render-horizontal.mp4')
  outVertical = (Join-Path $outDir 't3-render-vertical.mp4')
}
$metrics | ConvertTo-Json -Depth 8 | Set-Content (Join-Path $outDir "t3-render-metrics-$commit-$stamp.json") -Encoding utf8
Log 'RENDER PASS'
Write-Host ($metrics | ConvertTo-Json -Depth 6)
exit 0
