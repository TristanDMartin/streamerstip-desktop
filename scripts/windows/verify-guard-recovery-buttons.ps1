# Native Windows mouse-click verify: Keep Paused + Resume in Safe Mode on Preview Idle.
# Uses isolated Preview Idle data dir only — never the founder app.
$ErrorActionPreference = 'Stop'
$desktop = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$exe = Join-Path $desktop 'src-tauri\target\preview\tippy-studio-preview.exe'
$runtime = Join-Path (Split-Path $exe) 'tippy-runtime'
$data = Join-Path $env:LOCALAPPDATA 'Tippy Studio Preview Idle'
$outDir = 'C:\Users\Gaming\AppData\Local\Cursor\AgentStores\cursor_agent_stores\bc-a66b173d-b85b-4d96-bac0-47d1fc41d1b3\files\media\guard-recovery-verify'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$stamp = Get-Date -Format 'HHmmss'
$commit = (git -C $desktop rev-parse --short HEAD).Trim()
$log = Join-Path $outDir "guard-verify-$commit-$stamp.txt"
function Log([string]$msg) {
  $line = "$(Get-Date -Format o) $msg"
  Add-Content -LiteralPath $log -Value $line
  Write-Host $line
}
if (-not (Test-Path $exe)) { throw 'Preview exe missing' }
$sha = (Get-FileHash $exe -Algorithm SHA256).Hash

# Seed crash-recovery popup state (intensive blocked, emergency active).
# Must be UTF-8 without BOM — serde_json rejects BOM and falls back to defaults.
$guardPath = Join-Path $data 'tippy-guard-state.json'
function Write-GuardState([hashtable]$state) {
  $utf8 = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText($guardPath, ($state | ConvertTo-Json), $utf8)
}
Write-GuardState @{
  schemaVersion = 1
  profile = 'streaming_safe'
  crashRecovery = $true
  emergencyActive = $true
  uncleanExitCount = 1
  restartLoopBlocked = $false
  lastIssue = 'Tippy restarted after an unexpected stop. Intensive work stays paused.'
  lastEmergencyAt = (Get-Date).ToUniversalTime().ToString('o')
  updatedAt = (Get-Date).ToUniversalTime().ToString('o')
  pressureLevel = 'normal'
}

function Stop-Preview {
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
public class GuardVWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int ht, bool r);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(int f, int x, int y, int d, int e);
  public const int MOUSEEVENTF_LEFTDOWN = 0x0002;
  public const int MOUSEEVENTF_LEFTUP = 0x0004;
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
function Get-Hwnd([int]$seconds = 45) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    $script:hwnd = [IntPtr]::Zero
    [GuardVWin]::EnumWindows({
      param($h,$l)
      if (-not [GuardVWin]::IsWindowVisible($h)) { return $true }
      $sb = New-Object System.Text.StringBuilder 512
      [void][GuardVWin]::GetWindowText($h, $sb, $sb.Capacity)
      if ($sb.ToString() -eq 'Tippy Studio') { $script:hwnd = $h; return $false }
      return $true
    }, [IntPtr]::Zero) | Out-Null
    if ($script:hwnd -ne [IntPtr]::Zero) { return $script:hwnd }
    Start-Sleep -Milliseconds 400
  }
  throw 'Tippy Studio window missing'
}
function Cap([IntPtr]$hwnd, [string]$name) {
  [void][GuardVWin]::ShowWindow($hwnd, 9); [void][GuardVWin]::SetForegroundWindow($hwnd); Start-Sleep -Milliseconds 300
  $r = New-Object GuardVWin+RECT; [void][GuardVWin]::GetWindowRect($hwnd, [ref]$r)
  $w = [Math]::Max(1, $r.Right - $r.Left); $h = [Math]::Max(1, $r.Bottom - $r.Top)
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size($w, $h)))
  $path = Join-Path $outDir $name
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose(); Log "screenshot $name"; return $path
}
function Find-Button([System.Windows.Automation.AutomationElement]$root, [string]$name, [int]$waitSec = 12) {
  $deadline = (Get-Date).AddSeconds($waitSec)
  $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, $name)
  while ((Get-Date) -lt $deadline) {
    $el = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
    if ($el -and $el.Current.IsEnabled) { return $el }
    Start-Sleep -Milliseconds 250
  }
  return $null
}
function Click-Native([System.Windows.Automation.AutomationElement]$el, [string]$label) {
  $rect = $el.Current.BoundingRectangle
  if ($rect.Width -le 0 -or $rect.Height -le 0) { throw "button '$label' has empty bounds" }
  $x = [int]($rect.X + $rect.Width / 2)
  $y = [int]($rect.Y + $rect.Height / 2)
  [void][GuardVWin]::SetCursorPos($x, $y)
  Start-Sleep -Milliseconds 120
  [GuardVWin]::mouse_event([GuardVWin]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
  Start-Sleep -Milliseconds 40
  [GuardVWin]::mouse_event([GuardVWin]::MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
  Log "native_click '$label' at $x,$y"
}
function Read-Guard {
  return (Get-Content -LiteralPath $guardPath -Raw | ConvertFrom-Json)
}
function Popup-Visible([System.Windows.Automation.AutomationElement]$root) {
  $title = Find-Button $root 'Tippy paused processing to protect your PC' 1
  if ($title) { return $true }
  # Title is text, not button — search by name among all.
  $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  foreach ($el in $all) {
    if ($el.Current.Name -eq 'Tippy paused processing to protect your PC') { return $true }
  }
  return $false
}

Stop-Preview
$env:TIPPY_PACKAGED_RUNTIME = $runtime
$env:TIPPY_STREAMERSTIP_REACT_ROOT = Join-Path $runtime 'engine'
$env:TIPPY_DATA_DIR = $data
$env:TIPPY_SAFE_STARTUP = '1'
$env:TIPPY_RESOURCE_PROFILE = 'streaming_safe'
$env:TIPPY_T1_AUTOMATION = '1'
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $data 'webview'
$env:Path = "$(Join-Path $runtime 'bin');$env:Path"
Remove-Item Env:TIPPY_GUARD_SIMULATE -ErrorAction SilentlyContinue

Log "commit=$commit exeSha256=$sha data=$data"
Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe)
Start-Sleep 5
$hwnd = Get-Hwnd
[void][GuardVWin]::MoveWindow($hwnd, 40, 40, 1280, 860, $true)
Start-Sleep 2
$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
# Dismiss onboarding if present
$skip = Find-Button $root 'Skip' 3
if ($skip) { Click-Native $skip 'Skip'; Start-Sleep 1; $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd) }
$null = Cap $hwnd "guard-00-popup-$commit-$stamp.png"
if (-not (Popup-Visible $root)) { throw 'Emergency popup not visible at launch' }
Log 'popup_visible=true at launch'

# --- Keep Paused via native mouse click ---
$keep = Find-Button $root 'Keep Paused' 10
if (-not $keep) { throw 'Keep Paused button missing' }
Click-Native $keep 'Keep Paused'
Start-Sleep 2
$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
$null = Cap $hwnd "guard-01-after-keep-paused-$commit-$stamp.png"
$g1 = Read-Guard
Log ("after_keep_paused emergencyActive=$($g1.emergencyActive) crashRecovery=$($g1.crashRecovery)")
if ($g1.emergencyActive) { throw 'Keep Paused failed: emergencyActive still true' }
if (-not $g1.crashRecovery) { throw 'Keep Paused must leave crashRecovery true' }
if (Popup-Visible $root) { throw 'Keep Paused failed: popup still visible' }
Log 'Keep Paused OK — popup dismissed, intensive still blocked'

# Navigate while paused (projects)
$projects = Find-Button $root 'Projects' 6
if (-not $projects) {
  # Sidebar may use different label
  $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  foreach ($el in $all) {
    if ($el.Current.Name -match 'Projects|Library|Home|Settings') { $projects = $el; break }
  }
}
if ($projects) {
  Click-Native $projects 'nav'
  Start-Sleep 1.5
  $null = Cap $hwnd "guard-02-nav-while-paused-$commit-$stamp.png"
  Log 'navigation while paused OK'
} else {
  Log 'WARN: nav control not found; popup dismiss still verified'
}

# Re-arm emergency for Resume path
Stop-Preview
Write-GuardState @{
  schemaVersion = 1
  profile = 'streaming_safe'
  crashRecovery = $true
  emergencyActive = $true
  uncleanExitCount = 1
  restartLoopBlocked = $false
  lastIssue = 'Tippy restarted after an unexpected stop. Intensive work stays paused.'
  lastEmergencyAt = (Get-Date).ToUniversalTime().ToString('o')
  updatedAt = (Get-Date).ToUniversalTime().ToString('o')
  pressureLevel = 'normal'
}
Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe)
Start-Sleep 5
$hwnd = Get-Hwnd
[void][GuardVWin]::MoveWindow($hwnd, 40, 40, 1280, 860, $true)
Start-Sleep 2
$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
$skip = Find-Button $root 'Skip' 3
if ($skip) { Click-Native $skip 'Skip'; Start-Sleep 1; $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd) }
$null = Cap $hwnd "guard-03-popup-resume-$commit-$stamp.png"
$resume = Find-Button $root 'Resume in Safe Mode' 10
if (-not $resume) { throw 'Resume in Safe Mode button missing' }
if (-not $resume.Current.IsEnabled) { throw 'Resume in Safe Mode unexpectedly disabled' }
Click-Native $resume 'Resume in Safe Mode'
Start-Sleep 3
$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
$null = Cap $hwnd "guard-04-after-resume-$commit-$stamp.png"
$g2 = Read-Guard
Log ("after_resume emergencyActive=$($g2.emergencyActive) crashRecovery=$($g2.crashRecovery) profile=$($g2.profile)")
if ($g2.crashRecovery) { throw 'Resume failed: crashRecovery still true' }
if ($g2.emergencyActive) { throw 'Resume failed: emergencyActive still true' }
if ($g2.profile -ne 'streaming_safe') { throw "Resume profile=$($g2.profile) want streaming_safe" }
if (Popup-Visible $root) { throw 'Resume failed: popup still visible' }
Log 'Resume in Safe Mode OK'

# Confirm acknowledged popup does not reopen without new incident
Start-Sleep 6
$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
if (Popup-Visible $root) { throw 'Popup reopened without a new incident' }
$null = Cap $hwnd "guard-05-no-reopen-$commit-$stamp.png"
Log 'no_reopen_ok'

Stop-Preview
$metrics = [ordered]@{
  commit = $commit
  exeSha256 = $sha
  dataDir = $data
  keepPaused = @{ emergencyActive = $false; crashRecoveryRemained = $true; popupDismissed = $true }
  resumeSafeMode = @{ crashRecovery = $false; emergencyActive = $false; profile = 'streaming_safe'; popupDismissed = $true }
  noReopenWithoutIncident = $true
  quarantineNote = 'T1 Interrupted Seed moved under quarantine/t1-fixtures (not deleted)'
}
$metrics | ConvertTo-Json -Depth 5 | Set-Content (Join-Path $outDir "guard-verify-metrics-$commit-$stamp.json") -Encoding utf8
Log 'GUARD RECOVERY BUTTON VERIFY PASS'
Write-Host ($metrics | ConvertTo-Json -Depth 5)
exit 0
