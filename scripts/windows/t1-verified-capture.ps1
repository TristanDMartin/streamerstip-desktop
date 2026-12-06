# Fresh verified Home + New Project evidence with unique filenames.
$ErrorActionPreference = "Stop"
$commit = (git -C "E:\streamerstip-desktop-guard-integ" rev-parse --short HEAD).Trim()
$stamp = Get-Date -Format "HHmm"
$outDir = "C:\Users\Gaming\AppData\Local\Cursor\AgentStores\cursor_agent_stores\bc-a66b173d-b85b-4d96-bac0-47d1fc41d1b3\files\media\t1-idle\verified"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$data = Join-Path $env:LOCALAPPDATA "Tippy Studio Preview Design"
New-Item -ItemType Directory -Force -Path $data | Out-Null
Remove-Item -Recurse -Force (Join-Path $data "projects") -ErrorAction SilentlyContinue
@{
  schemaVersion = 1; profile = "streaming_safe"; crashRecovery = $false; emergencyActive = $false
  uncleanExitCount = 0; restartLoopBlocked = $false; lastIssue = $null; lastEmergencyAt = $null
  updatedAt = (Get-Date).ToUniversalTime().ToString("o")
} | ConvertTo-Json | Set-Content (Join-Path $data "tippy-guard-state.json") -Encoding utf8
$log = Join-Path $outDir "verified-capture-log-$commit-$stamp.txt"
$exe = "E:\streamerstip-desktop-guard-integ\src-tauri\target\preview\tippy-studio-preview.exe"
$sha = (Get-FileHash $exe -Algorithm SHA256).Hash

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
public class VerCap {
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
    [VerCap]::EnumWindows({
      param($h,$l)
      if (-not [VerCap]::IsWindowVisible($h)) { return $true }
      $sb = New-Object System.Text.StringBuilder 512
      [void][VerCap]::GetWindowText($h, $sb, $sb.Capacity)
      if ($sb.ToString() -eq "Tippy Studio") { $script:hwnd = $h; return $false }
      return $true
    }, [IntPtr]::Zero) | Out-Null
    if ($script:hwnd -ne [IntPtr]::Zero) { return $script:hwnd }
    Start-Sleep -Milliseconds 400
  }
  throw "window missing"
}
function Cap([IntPtr]$hwnd, [string]$name) {
  [void][VerCap]::ShowWindow($hwnd, 9); [void][VerCap]::SetForegroundWindow($hwnd); Start-Sleep -Milliseconds 600
  $r = New-Object VerCap+RECT; [void][VerCap]::GetWindowRect($hwnd, [ref]$r)
  $w = [Math]::Max(1, $r.Right - $r.Left); $h = [Math]::Max(1, $r.Bottom - $r.Top)
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size($w, $h)))
  $path = Join-Path $outDir $name
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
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
Start-Process $exe -WorkingDirectory (Split-Path $exe)
Start-Sleep 8
$hwnd = Get-Hwnd
$lines = @()
$lines += "commit=$commit"
$lines += "stamp=$stamp"
$lines += "exe=$exe"
$lines += "sha256=$sha"
$lines += "exeWrite=$(Get-Item $exe).LastWriteTime"
[void][VerCap]::MoveWindow($hwnd, 40, 40, 1440, 900, $true); Start-Sleep 0.7
Sidebar "expand"
Theme "dark"; Nav "home"; $lines += Cap $hwnd "home-dark-$commit-$stamp.png"
Nav "new-project"; $lines += Cap $hwnd "new-project-dark-$commit-$stamp.png"
Nav "settings"; $lines += Cap $hwnd "settings-about-dark-$commit-$stamp.png"
Theme "light"; Nav "home"; $lines += Cap $hwnd "home-light-$commit-$stamp.png"
Nav "new-project"; $lines += Cap $hwnd "new-project-light-$commit-$stamp.png"
Nav "settings"; $lines += Cap $hwnd "settings-about-light-$commit-$stamp.png"
Theme "dark"; Nav "home"
[void][VerCap]::MoveWindow($hwnd, 40, 40, 1100, 720, $true); Start-Sleep 0.5; $lines += Cap $hwnd "home-resize-1100-$commit-$stamp.png"
Sidebar "collapse"; $lines += Cap $hwnd "home-collapsed-$commit-$stamp.png"
Sidebar "expand"
Stop-TippyPreview
$lines | Set-Content $log
$lines | ForEach-Object { Write-Host $_ }
