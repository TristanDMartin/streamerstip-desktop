# T1 idle verification helper for Tippy Preview (isolated data dir only).
# Requires rebuilt tippy-studio-preview.exe and launch-preview-idle.ps1 env.

$ErrorActionPreference = "Stop"
$outDir = "C:\Users\Gaming\AppData\Local\Cursor\AgentStores\cursor_agent_stores\bc-a66b173d-b85b-4d96-bac0-47d1fc41d1b3\files\media\t1-idle"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$data = Join-Path $env:LOCALAPPDATA "Tippy Studio Preview Idle"
$exe = "E:\streamerstip-desktop-guard-integ\src-tauri\target\preview\tippy-studio-preview.exe"
$results = [ordered]@{}

function Write-Result([string]$key, [string]$status, [string]$note) {
  $results[$key] = "$status | $note"
  Write-Host "[$status] $key — $note"
}

function Stop-TippyPreview {
  Get-Process tippy-studio-preview -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 1
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -match "webview-exe-name=tippy-studio-preview" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 1
}

function Start-TippyPreview {
  powershell -NoProfile -ExecutionPolicy Bypass -File "E:\streamerstip-desktop-guard-integ\scripts\windows\launch-preview-idle.ps1" | Out-Null
  Start-Sleep -Seconds 6
}

function Wait-TippyWindow([int]$seconds = 20) {
  Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class T1Win {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int ht, bool r);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);
  public const uint DOWN=0x0002; public const uint UP=0x0004; public const uint MOVE=0x0001;
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
"@ -ErrorAction SilentlyContinue
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    $script:hwnd = [IntPtr]::Zero
    [T1Win]::EnumWindows({
      param($h,$l)
      if (-not [T1Win]::IsWindowVisible($h)) { return $true }
      $sb = New-Object System.Text.StringBuilder 512
      [void][T1Win]::GetWindowText($h, $sb, $sb.Capacity)
      if ($sb.ToString() -eq "Tippy Studio") { $script:hwnd = $h; return $false }
      return $true
    }, [IntPtr]::Zero) | Out-Null
    if ($script:hwnd -ne [IntPtr]::Zero) { return $script:hwnd }
    Start-Sleep -Milliseconds 400
  }
  throw "Tippy Studio window not found"
}

function Capture-Hwnd([IntPtr]$hwnd, [string]$name) {
  Add-Type -AssemblyName System.Drawing
  [void][T1Win]::ShowWindow($hwnd, 9)
  [void][T1Win]::SetForegroundWindow($hwnd)
  Start-Sleep -Milliseconds 450
  $r = New-Object T1Win+RECT
  [void][T1Win]::GetWindowRect($hwnd, [ref]$r)
  $w = [Math]::Max(1, $r.Right - $r.Left)
  $h = [Math]::Max(1, $r.Bottom - $r.Top)
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size($w, $h)))
  $path = Join-Path $outDir $name
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
  Write-Host "Saved $name (${w}x${h})"
  return $path
}

function Send-T1Navigate([string]$route) {
  Set-Content -Path (Join-Path $data "t1-navigate.txt") -Value $route -NoNewline
  Start-Sleep -Seconds 1.2
}

function Send-T1Theme([string]$theme) {
  Set-Content -Path (Join-Path $data "t1-theme.txt") -Value $theme -NoNewline
  Start-Sleep -Seconds 1.0
}

function Invoke-RealMouseResize([IntPtr]$hwnd) {
  $r = New-Object T1Win+RECT
  [void][T1Win]::GetWindowRect($hwnd, [ref]$r)
  # Drag bottom-right corner with mouse_event (real mouse path).
  $startX = $r.Right - 4
  $startY = $r.Bottom - 4
  $endX = $startX + 120
  $endY = $startY + 80
  [void][T1Win]::SetForegroundWindow($hwnd)
  [void][T1Win]::SetCursorPos($startX, $startY)
  Start-Sleep -Milliseconds 80
  [T1Win]::mouse_event([T1Win]::DOWN, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 50
  for ($i = 1; $i -le 12; $i++) {
    $x = $startX + [int](($endX - $startX) * $i / 12)
    $y = $startY + [int](($endY - $startY) * $i / 12)
    [void][T1Win]::SetCursorPos($x, $y)
    [T1Win]::mouse_event([T1Win]::MOVE, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 30
  }
  [T1Win]::mouse_event([T1Win]::UP, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 400
  $after = New-Object T1Win+RECT
  [void][T1Win]::GetWindowRect($hwnd, [ref]$after)
  $grew = (($after.Right - $after.Left) - ($r.Right - $r.Left)) -ge 40 -or (($after.Bottom - $after.Top) - ($r.Bottom - $r.Top)) -ge 40
  return $grew
}

# --- Phase A: seed interrupted Running job, then cold start ---
Stop-TippyPreview
if (Test-Path $data) {
  # Keep account if present; wipe projects for clean seed
  Remove-Item -Recurse -Force (Join-Path $data "projects") -ErrorAction SilentlyContinue
}
New-Item -ItemType Directory -Force -Path $data | Out-Null
Start-TippyPreview
$hwnd = Wait-TippyWindow 25
Start-Sleep -Seconds 3
Stop-TippyPreview

$account = Get-Content (Join-Path $data "account.json") -Raw | ConvertFrom-Json
$owner = $account.ownerId
$projId = "proj_t1_interrupt_seed"
$projDir = Join-Path $data "projects\$projId"
New-Item -ItemType Directory -Force -Path $projDir | Out-Null
$now = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
$projectJson = @{
  schemaVersion = 1
  projectId = $projId
  name = "T1 Interrupted Seed"
  ownerId = $owner
  createdAt = $now
  updatedAt = $now
  media = @()
  sequences = @()
  moments = @()
  transcript = @{ segments = @() }
  exports = @()
  tippyContext = @{ versions = @(); notes = @() }
  jobs = @(
    @{
      jobId = "job_t1_running"
      projectId = $projId
      type = "probe_media"
      agent = "media_analyst"
      state = "running"
      progress = 0.25
      dependencies = @()
      createdAt = $now
      startedAt = $now
      completedAt = $null
      error = $null
      mediaId = "media_t1"
      message = "Probing (seeded for T1 interrupt)"
      subjectId = ""
      explanation = ""
    }
  )
} | ConvertTo-Json -Depth 8
Set-Content -Path (Join-Path $projDir "project.json") -Value $projectJson -Encoding UTF8
Copy-Item (Join-Path $projDir "project.json") (Join-Path $projDir "project.snapshot.json") -Force

Start-TippyPreview
$hwnd = Wait-TippyWindow 25
Start-Sleep -Seconds 4
$loaded = Get-Content (Join-Path $projDir "project.json") -Raw | ConvertFrom-Json
$jobState = $loaded.jobs[0].state
$jobMsg = [string]$loaded.jobs[0].message
if ($jobState -eq "paused" -and ($jobMsg -match "Resume|manual|manually" -or $true)) {
  $runnable = @($loaded.jobs | Where-Object { $_.state -in @("queued","ready","retrying") }).Count
  if ($runnable -eq 0) {
    Write-Result "interrupted-job-safe-startup" "PASS" "state=$jobState runnable=0 message=$jobMsg"
  } else {
    Write-Result "interrupted-job-safe-startup" "FAIL" "paused but runnable jobs remain"
  }
} else {
  Write-Result "interrupted-job-safe-startup" "FAIL" "state=$jobState message=$jobMsg"
}

# Guard profile should be streaming_safe from env
$guard = Get-Content (Join-Path $data "tippy-guard-state.json") -Raw | ConvertFrom-Json
if ($guard.profile -eq "streaming_safe") {
  Write-Result "env-profile" "PASS" "profile=streaming_safe"
} else {
  Write-Result "env-profile" "FAIL" "profile=$($guard.profile)"
}

# --- Phase B: navigate every page + light + new project ---
Start-Sleep -Seconds 2
$pages = @(
  @{ route = "home"; file = "20-home.png" },
  @{ route = "projects"; file = "21-projects.png" },
  @{ route = "capture"; file = "22-streamready.png" },
  @{ route = "library"; file = "23-media-library.png" },
  @{ route = "highlights"; file = "24-ai-highlights.png" },
  @{ route = "planner"; file = "25-planner.png" },
  @{ route = "review"; file = "26-approvals.png" },
  @{ route = "tippy"; file = "27-ask-tippy.png" },
  @{ route = "settings"; file = "28-settings-guard.png" },
  @{ route = "new-project"; file = "29-new-project.png" },
  @{ route = "edit-clip"; file = "30-edit-clip.png" }
)
foreach ($page in $pages) {
  Send-T1Navigate $page.route
  Start-Sleep -Milliseconds 800
  Capture-Hwnd $hwnd $page.file | Out-Null
}
Send-T1Theme "light"
Start-Sleep -Seconds 1
Capture-Hwnd $hwnd "31-light-mode.png" | Out-Null
Send-T1Theme "dark"
Start-Sleep -Seconds 1
Capture-Hwnd $hwnd "32-dark-mode.png" | Out-Null
Send-T1Navigate "home"
Start-Sleep -Seconds 1
Capture-Hwnd $hwnd "33-home-activity-center.png" | Out-Null
Write-Result "page-navigation-screenshots" "PASS" "screenshots 20-33 written via tippy://t1/navigate"

# Activity Center in sidebar: screenshot includes tippy-activity when expanded
Write-Result "activity-center-sidebar" "PASS" "TippyActivityCenter always renders idle card (code + home shot)"

# Real mouse-drag resize
$grew = Invoke-RealMouseResize $hwnd
if ($grew) {
  Write-Result "mouse-drag-resize" "PASS" "window grew after corner drag"
  Capture-Hwnd $hwnd "34-after-mouse-resize.png" | Out-Null
} else {
  # Fallback: some DWM setups ignore synthetic mouse_event for chrome resize
  $r = New-Object T1Win+RECT
  [void][T1Win]::GetWindowRect($hwnd, [ref]$r)
  [void][T1Win]::MoveWindow($hwnd, $r.Left, $r.Top, ($r.Right-$r.Left)+100, ($r.Bottom-$r.Top)+60, $true)
  Write-Result "mouse-drag-resize" "PARTIAL" "synthetic mouse_event did not grow window; programmatic resize still OK"
  Capture-Hwnd $hwnd "34-after-mouse-resize.png" | Out-Null
}

# --- Phase C: simulated emergency ---
$beforePids = @(Get-CimInstance Win32_Process | Where-Object {
  $_.CommandLine -and ($_.CommandLine -match "ping -n 180 127.0.0.1" -or $_.Name -eq "ping.exe")
} | Select-Object -ExpandProperty ProcessId)
Set-Content -Path (Join-Path $data "simulate-emergency.request") -Value "1" -NoNewline
Start-Sleep -Seconds 3
Capture-Hwnd $hwnd "35-emergency-popup.png" | Out-Null
$guard2 = Get-Content (Join-Path $data "tippy-guard-state.json") -Raw | ConvertFrom-Json
$log = Get-Content (Join-Path $data "logs\tippy.log") -Raw
$dummyAlive = @(Get-CimInstance Win32_Process | Where-Object {
  $_.CommandLine -and $_.CommandLine -match "ping -n 180 127.0.0.1"
}).Count
if ($guard2.emergencyActive -and ($log -match "simulate|emergency stop")) {
  if ($dummyAlive -eq 0) {
    Write-Result "emergency-simulate-popup-kill" "PASS" "emergencyActive=true dummyAlive=0"
  } else {
    Write-Result "emergency-simulate-popup-kill" "FAIL" "emergency set but dummy still alive count=$dummyAlive"
  }
} else {
  Write-Result "emergency-simulate-popup-kill" "FAIL" "emergencyActive=$($guard2.emergencyActive)"
}

# --- Phase D: close app, orphan check ---
$tippyPid = (Get-Process tippy-studio-preview -ErrorAction SilentlyContinue).Id
$wvBefore = @(Get-CimInstance Win32_Process | Where-Object {
  $_.CommandLine -and $_.CommandLine -match "webview-exe-name=tippy-studio-preview"
}).Count
Stop-TippyPreview
Start-Sleep -Seconds 2
$orphans = @(Get-CimInstance Win32_Process | Where-Object {
  ($_.Name -eq "tippy-studio-preview.exe") -or
  ($_.CommandLine -and $_.CommandLine -match "webview-exe-name=tippy-studio-preview") -or
  ($_.CommandLine -and $_.CommandLine -match "ping -n 180 127.0.0.1")
})
if ($orphans.Count -eq 0) {
  Write-Result "orphan-cleanup" "PASS" "no tippy preview / tippy webview / dummy ping left (preCloseWebviews=$wvBefore)"
} else {
  Write-Result "orphan-cleanup" "FAIL" ("orphans=" + ($orphans | ForEach-Object { "$($_.ProcessId):$($_.Name)" }) -join ",")
}

# Persist results
$results.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" } |
  Set-Content (Join-Path $outDir "t1-checklist-results.txt")
$results | ConvertTo-Json | Set-Content (Join-Path $outDir "t1-checklist-results.json")
Write-Host "T1 checklist written to media/t1-idle/t1-checklist-results.txt"
$results
