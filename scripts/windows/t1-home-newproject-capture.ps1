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
function Nav([string]$route) { Set-Content (Join-Path $data "t1-navigate.txt") $route -NoNewline; Start-Sleep 1.3 }
function Theme([string]$theme) { Set-Content (Join-Path $data "t1-theme.txt") $theme -NoNewline; Start-Sleep 1.1 }
function Sidebar([string]$mode) { Set-Content (Join-Path $data "t1-sidebar.txt") $mode -NoNewline; Start-Sleep 1.1 }

Stop-TippyPreview
$env:TIPPY_SAFE_STARTUP="1"; $env:TIPPY_RESOURCE_PROFILE="streaming_safe"; $env:TIPPY_PARALLEL_LIMIT="1"
$env:TIPPY_FFMPEG_THREADS="1"; $env:TIPPY_T1_AUTOMATION="1"; $env:TIPPY_GUARD_SIMULATE="1"; $env:TIPPY_DATA_DIR=$data
$exe = "E:\streamerstip-desktop-guard-integ\src-tauri\target\preview\tippy-studio-preview.exe"
Start-Process $exe -WorkingDirectory (Split-Path $exe)
Start-Sleep 7
$hwnd = Get-Hwnd
$lines = @()
[void][HNP]::MoveWindow($hwnd, 40, 40, 1440, 900, $true); Start-Sleep 0.6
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
Stop-TippyPreview
$lines | Set-Content $log
$lines | ForEach-Object { Write-Host $_ }
