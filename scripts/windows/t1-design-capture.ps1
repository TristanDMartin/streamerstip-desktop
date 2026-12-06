# Capture corrected Tippy Studio design (dark/light) + resize evidence. Idle only.
$ErrorActionPreference = "Stop"
$outDir = "C:\Users\Gaming\AppData\Local\Cursor\AgentStores\cursor_agent_stores\bc-a66b173d-b85b-4d96-bac0-47d1fc41d1b3\files\media\t1-idle"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
# Clean isolated dir so crash-recovery popup does not cover design screenshots.
# Idle interrupt-seed evidence remains in Tippy Studio Preview Idle.
$data = Join-Path $env:LOCALAPPDATA "Tippy Studio Preview Design"
$log = Join-Path $outDir "design-capture-log.txt"
New-Item -ItemType Directory -Force -Path $data | Out-Null
Remove-Item -Recurse -Force (Join-Path $data "projects") -ErrorAction SilentlyContinue
@{
  schemaVersion = 1
  profile = "streaming_safe"
  crashRecovery = $false
  emergencyActive = $false
  uncleanExitCount = 0
  restartLoopBlocked = $false
  lastIssue = $null
  lastEmergencyAt = $null
  updatedAt = (Get-Date).ToUniversalTime().ToString("o")
} | ConvertTo-Json | Set-Content -Path (Join-Path $data "tippy-guard-state.json") -Encoding utf8

function Stop-TippyPreview {
  Get-Process tippy-studio-preview -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 1
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -match "webview-exe-name=tippy-studio-preview" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 1
}

Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class DesignWin {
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
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int n);
  public const uint DOWN=0x0002; public const uint UP=0x0004; public const uint MOVE=0x0001;
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
"@ -ErrorAction SilentlyContinue
Add-Type -AssemblyName System.Drawing

function Get-TippyHwnd([int]$seconds = 25) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    $script:hwnd = [IntPtr]::Zero
    [DesignWin]::EnumWindows({
      param($h,$l)
      if (-not [DesignWin]::IsWindowVisible($h)) { return $true }
      $sb = New-Object System.Text.StringBuilder 512
      [void][DesignWin]::GetWindowText($h, $sb, $sb.Capacity)
      if ($sb.ToString() -eq "Tippy Studio") { $script:hwnd = $h; return $false }
      return $true
    }, [IntPtr]::Zero) | Out-Null
    if ($script:hwnd -ne [IntPtr]::Zero) { return $script:hwnd }
    Start-Sleep -Milliseconds 400
  }
  throw "Tippy Studio window not found"
}

function Capture-Hwnd([IntPtr]$hwnd, [string]$name) {
  [void][DesignWin]::ShowWindow($hwnd, 9)
  [void][DesignWin]::SetForegroundWindow($hwnd)
  Start-Sleep -Milliseconds 500
  $r = New-Object DesignWin+RECT
  [void][DesignWin]::GetWindowRect($hwnd, [ref]$r)
  $w = [Math]::Max(1, $r.Right - $r.Left)
  $h = [Math]::Max(1, $r.Bottom - $r.Top)
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size($w, $h)))
  $path = Join-Path $outDir $name
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
  Write-Host "Saved $name (${w}x${h})"
  return "$name ${w}x${h}"
}

function Send-Nav([string]$route) {
  Set-Content -Path (Join-Path $data "t1-navigate.txt") -Value $route -NoNewline
  Start-Sleep -Seconds 1.3
}
function Send-Theme([string]$theme) {
  Set-Content -Path (Join-Path $data "t1-theme.txt") -Value $theme -NoNewline
  Start-Sleep -Seconds 1.1
}

Stop-TippyPreview
$env:TIPPY_SAFE_STARTUP = "1"
$env:TIPPY_RESOURCE_PROFILE = "streaming_safe"
$env:TIPPY_PARALLEL_LIMIT = "1"
$env:TIPPY_FFMPEG_THREADS = "1"
$env:TIPPY_T1_AUTOMATION = "1"
$env:TIPPY_GUARD_SIMULATE = "1"
$env:TIPPY_DATA_DIR = $data
$exe = "E:\streamerstip-desktop-guard-integ\src-tauri\target\preview\tippy-studio-preview.exe"
Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe)
Start-Sleep -Seconds 7
$hwnd = Get-TippyHwnd
[void][DesignWin]::MoveWindow($hwnd, 40, 40, 1360, 860, $true)
Start-Sleep -Seconds 1

$lines = @()
Send-Theme "dark"
$lines += Capture-Hwnd $hwnd "50-home-dark.png"
Send-Theme "light"
$lines += Capture-Hwnd $hwnd "51-home-light.png"
Send-Theme "dark"

$pages = @(
  @{ r="projects"; f="52-projects-dark.png" },
  @{ r="capture"; f="53-streamready-dark.png" },
  @{ r="library"; f="54-library-dark.png" },
  @{ r="highlights"; f="55-highlights-dark.png" },
  @{ r="review"; f="56-approvals-dark.png" },
  @{ r="settings"; f="57-settings-dark.png" },
  @{ r="new-project"; f="58-new-project-dark.png" },
  @{ r="home"; f="59-home-collapsed-prep.png" }
)
foreach ($p in $pages) {
  Send-Nav $p.r
  $lines += Capture-Hwnd $hwnd $p.f
}

# Collapse sidebar via topbar isn't file-driven; capture expanded then programmatic narrow + MoveWindow sizes.
Send-Nav "home"
[void][DesignWin]::MoveWindow($hwnd, 40, 40, 1100, 700, $true)
Start-Sleep -Milliseconds 600
$lines += Capture-Hwnd $hwnd "60-resize-1100x700.png"
[void][DesignWin]::MoveWindow($hwnd, 40, 40, 1600, 980, $true)
Start-Sleep -Milliseconds 600
$lines += Capture-Hwnd $hwnd "61-resize-1600x980.png"

# Continuous MoveWindow resize path (edge/corner growth)
$r = New-Object DesignWin+RECT
[void][DesignWin]::GetWindowRect($hwnd, [ref]$r)
$baseW = $r.Right - $r.Left
$baseH = $r.Bottom - $r.Top
for ($i = 1; $i -le 8; $i++) {
  [void][DesignWin]::MoveWindow($hwnd, 40, 40, $baseW - 20*$i, $baseH - 12*$i, $true)
  Start-Sleep -Milliseconds 80
}
for ($i = 8; $i -ge 0; $i--) {
  [void][DesignWin]::MoveWindow($hwnd, 40, 40, $baseW - 20*$i, $baseH - 12*$i, $true)
  Start-Sleep -Milliseconds 80
}
Start-Sleep -Milliseconds 400
$after = New-Object DesignWin+RECT
[void][DesignWin]::GetWindowRect($hwnd, [ref]$after)
$lines += Capture-Hwnd $hwnd "62-resize-restored.png"
$resizeNote = "MoveWindow continuous resize restored to $(($after.Right-$after.Left))x$(($after.Bottom-$after.Top))"
$lines += $resizeNote

# Mouse corner drag attempt
$startX = $after.Right - 4
$startY = $after.Bottom - 4
[void][DesignWin]::SetForegroundWindow($hwnd)
[void][DesignWin]::SetCursorPos($startX, $startY)
Start-Sleep -Milliseconds 80
[DesignWin]::mouse_event([DesignWin]::DOWN, 0, 0, 0, [UIntPtr]::Zero)
for ($i = 1; $i -le 10; $i++) {
  [void][DesignWin]::SetCursorPos($startX + 10*$i, $startY + 8*$i)
  [DesignWin]::mouse_event([DesignWin]::MOVE, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 35
}
[DesignWin]::mouse_event([DesignWin]::UP, 0, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 400
$drag = New-Object DesignWin+RECT
[void][DesignWin]::GetWindowRect($hwnd, [ref]$drag)
$grew = (($drag.Right - $drag.Left) - ($after.Right - $after.Left)) -ge 30 -or (($drag.Bottom - $drag.Top) - ($after.Bottom - $after.Top)) -ge 30
$lines += Capture-Hwnd $hwnd "63-mouse-drag-resize.png"
$lines += "mouse-drag-grew=$grew before=$(($after.Right-$after.Left))x$(($after.Bottom-$after.Top)) after=$(($drag.Right-$drag.Left))x$(($drag.Bottom-$drag.Top))"

Send-Theme "light"
Send-Nav "home"
$lines += Capture-Hwnd $hwnd "64-home-light-final.png"
Send-Nav "settings"
$lines += Capture-Hwnd $hwnd "65-settings-light.png"

Stop-TippyPreview
Start-Sleep -Seconds 2
$orphans = @(Get-Process tippy-studio-preview -ErrorAction SilentlyContinue)
$lines += "orphans-after-close=$($orphans.Count)"
$lines | Set-Content -Path $log
Write-Host "Wrote $log"
$lines | ForEach-Object { Write-Host $_ }
