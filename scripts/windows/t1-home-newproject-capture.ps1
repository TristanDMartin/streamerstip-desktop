# Capture Home + New Project only (founder visual review). Idle Preview, no imports.
$ErrorActionPreference = "Stop"
$outDir = "C:\Users\Gaming\AppData\Local\Cursor\AgentStores\cursor_agent_stores\bc-a66b173d-b85b-4d96-bac0-47d1fc41d1b3\files\media\t1-idle"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$data = Join-Path $env:LOCALAPPDATA "Tippy Studio Preview Design"
New-Item -ItemType Directory -Force -Path $data | Out-Null
Remove-Item -Recurse -Force (Join-Path $data "projects") -ErrorAction SilentlyContinue
@{
  schemaVersion = 1; profile = "streaming_safe"; crashRecovery = $false; emergencyActive = $false
  uncleanExitCount = 0; restartLoopBlocked = $false; lastIssue = $null; lastEmergencyAt = $null
  updatedAt = (Get-Date).ToUniversalTime().ToString("o")
} | ConvertTo-Json | Set-Content (Join-Path $data "tippy-guard-state.json") -Encoding utf8
$log = Join-Path $outDir "home-newproject-capture-log.txt"

function Stop-TippyPreview {
  Get-Process tippy-studio-preview -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep 1
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -match "webview-exe-name=tippy-studio-preview" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep 1
}
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public class HNP {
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
"@ -ErrorAction SilentlyContinue
Add-Type -AssemblyName System.Drawing
function Get-Hwnd([int]$seconds = 25) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    $script:hwnd = [IntPtr]::Zero
    [HNP]::EnumWindows({
      param($h,$l)
      if (-not [HNP]::IsWindowVisible($h)) { return $true }
      $sb = New-Object System.Text.StringBuilder 512
      [void][HNP]::GetWindowText($h, $sb, $sb.Capacity)
      if ($sb.ToString() -eq "Tippy Studio") { $script:hwnd = $h; return $false }
      return $true
    }, [IntPtr]::Zero) | Out-Null
    if ($script:hwnd -ne [IntPtr]::Zero) { return $script:hwnd }
    Start-Sleep -Milliseconds 400
  }
  throw "window missing"
}
function Cap([IntPtr]$hwnd, [string]$name) {
  [void][HNP]::ShowWindow($hwnd, 9); [void][HNP]::SetForegroundWindow($hwnd); Start-Sleep -Milliseconds 500
  $r = New-Object HNP+RECT; [void][HNP]::GetWindowRect($hwnd, [ref]$r)
  $w = [Math]::Max(1, $r.Right - $r.Left); $h = [Math]::Max(1, $r.Bottom - $r.Top)
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size($w, $h)))
  $bmp.Save((Join-Path $outDir $name), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose(); Write-Host "Saved $name (${w}x${h})"; return "$name ${w}x${h}"
}
function Write-Utf8NoBom([string]$path, [string]$value) {
  $utf8 = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText($path, $value, $utf8)
}
function Nav([string]$route) { Write-Utf8NoBom (Join-Path $data "t1-navigate.txt") $route; Start-Sleep 1.5 }
function Theme([string]$theme) { Write-Utf8NoBom (Join-Path $data "t1-theme.txt") $theme; Start-Sleep 1.3 }
function Sidebar([string]$mode) { Write-Utf8NoBom (Join-Path $data "t1-sidebar.txt") $mode; Start-Sleep 1.3 }

Stop-TippyPreview
$env:TIPPY_SAFE_STARTUP="1"; $env:TIPPY_RESOURCE_PROFILE="streaming_safe"; $env:TIPPY_PARALLEL_LIMIT="1"
$env:TIPPY_FFMPEG_THREADS="1"; $env:TIPPY_T1_AUTOMATION="1"; $env:TIPPY_GUARD_SIMULATE="1"; $env:TIPPY_DATA_DIR=$data
$exe = "E:\streamerstip-desktop-guard-integ\src-tauri\target\preview\tippy-studio-preview.exe"
Start-Process $exe -WorkingDirectory (Split-Path $exe)
Start-Sleep 7
$hwnd = Get-Hwnd
$lines = @()
[void][HNP]::MoveWindow($hwnd, 40, 40, 1440, 900, $true); Start-Sleep 0.6
Sidebar "expand"
Theme "dark"; Nav "home"; $lines += Cap $hwnd "70-home-dark.png"
Nav "new-project"; $lines += Cap $hwnd "71-new-project-dark.png"
Theme "light"; Nav "home"; $lines += Cap $hwnd "72-home-light.png"
Nav "new-project"; $lines += Cap $hwnd "73-new-project-light.png"
Theme "dark"; Nav "home"
[void][HNP]::MoveWindow($hwnd, 40, 40, 1100, 720, $true); Start-Sleep 0.5; $lines += Cap $hwnd "74-home-resize-1100.png"
[void][HNP]::MoveWindow($hwnd, 40, 40, 1600, 980, $true); Start-Sleep 0.5; $lines += Cap $hwnd "75-home-resize-1600.png"
[void][HNP]::MoveWindow($hwnd, 40, 40, 900, 700, $true); Start-Sleep 0.6; $lines += Cap $hwnd "76-home-narrow-900.png"
Nav "new-project"; $lines += Cap $hwnd "77-new-project-resize-900.png"
[void][HNP]::MoveWindow($hwnd, 40, 40, 1440, 900, $true); Start-Sleep 0.5
Theme "dark"; Nav "home"; Sidebar "collapse"; $lines += Cap $hwnd "78-home-sidebar-collapsed.png"
Sidebar "expand"
# Maximize / restore (native Windows chrome)
[void][HNP]::ShowWindow($hwnd, 3); Start-Sleep 0.8; $lines += Cap $hwnd "79-home-maximized.png"
[void][HNP]::ShowWindow($hwnd, 9); Start-Sleep 0.6
[void][HNP]::MoveWindow($hwnd, 40, 40, 1440, 900, $true); Start-Sleep 0.4
$lines += Cap $hwnd "80-home-restored.png"
# Native drag resize attempt (bottom-right grip)
Add-Type -AssemblyName System.Windows.Forms -ErrorAction SilentlyContinue
try {
  $r = New-Object HNP+RECT; [void][HNP]::GetWindowRect($hwnd, [ref]$r)
  $sx = $r.Right - 4; $sy = $r.Bottom - 4
  [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point($sx, $sy)
  Start-Sleep -Milliseconds 200
  # mouse_event left down/up via user32 for a short drag
  Add-Type @"
using System; using System.Runtime.InteropServices;
public class DragResize {
  [DllImport("user32.dll")] public static extern void mouse_event(int f, int dx, int dy, int d, int e);
  public const int LEFTDOWN=0x0002, LEFTUP=0x0004, MOVE=0x0001, ABSOLUTE=0x8000;
}
"@ -ErrorAction SilentlyContinue
  [DragResize]::mouse_event(0x0002, 0, 0, 0, 0)
  Start-Sleep -Milliseconds 80
  [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(($sx - 120), ($sy - 80))
  Start-Sleep -Milliseconds 120
  [DragResize]::mouse_event(0x0001, 0, 0, 0, 0)
  Start-Sleep -Milliseconds 80
  [DragResize]::mouse_event(0x0004, 0, 0, 0, 0)
  Start-Sleep 0.5
  $lines += Cap $hwnd "81-home-drag-resize.png"
} catch {
  $lines += "81-home-drag-resize.png SKIPPED (founder hand-check needed): $($_.Exception.Message)"
}
Stop-TippyPreview
$lines | Set-Content $log
$lines | ForEach-Object { Write-Host $_ }
