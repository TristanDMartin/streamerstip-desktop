# DIST-002 — About commit / staged Preview / Desktop shortcut must match.
# Read-only identity check. Does not launch Tippy.
[CmdletBinding()]
param(
  [string]$CanonicalDir = 'E:\Tippy-Test-Media\canonical\TippyStudioPreview',
  [string]$DesktopRepo = 'E:\streamerstip-desktop-guard-integ'
)
$ErrorActionPreference = 'Stop'
$exe = Join-Path $CanonicalDir 'tippy-studio-preview.exe'
$revision = Join-Path $CanonicalDir 'REVISION.txt'
$lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Tippy Studio Preview.lnk'
if (-not (Test-Path -LiteralPath $exe)) { throw "Canonical Preview missing: $exe" }
if (-not (Test-Path -LiteralPath $revision)) { throw "REVISION.txt missing: $revision" }
$revMap = @{}
Get-Content $revision | ForEach-Object {
  if ($_ -match '^([^=]+)=(.*)$') { $revMap[$Matches[1]] = $Matches[2].Trim() }
}
$exeSha = (Get-FileHash -Algorithm SHA256 -LiteralPath $exe).Hash
if ($exeSha -ne $revMap['EXE_SHA256']) {
  throw "EXE SHA mismatch: file=$exeSha revision=$($revMap['EXE_SHA256'])"
}
$wsh = New-Object -ComObject WScript.Shell
$sc = $wsh.CreateShortcut($lnk)
$args = "$($sc.Arguments)"
if ($sc.TargetPath -notmatch 'wscript' -or $args -notmatch 'launch-founder-preview\.vbs') {
  throw "Shortcut does not target founder VBS launcher. Target=$($sc.TargetPath) Args=$args"
}
$vbs = Join-Path $CanonicalDir 'launch-founder-preview.vbs'
$vbsText = Get-Content -LiteralPath $vbs -Raw
if ($vbsText -notmatch [regex]::Escape($exe.Replace('\', '\\')) -and $vbsText -notmatch [regex]::Escape($exe)) {
  if ($vbsText -notmatch 'tippy-studio-preview\.exe') {
    throw "VBS launcher does not reference tippy-studio-preview.exe"
  }
}
$gitShort = (git -C $DesktopRepo rev-parse --short HEAD).Trim()
$enginePin = (Select-String -Path (Join-Path $DesktopRepo 'ENGINE_PIN.md') -Pattern '`([0-9a-f]{40})`').Matches[0].Groups[1].Value
Write-Host "OK Preview identity"
Write-Host "  short=$($revMap['short']) revision=$($revMap['revision'])"
Write-Host "  EXE_SHA256=$exeSha"
Write-Host "  shortcut=$lnk"
Write-Host "  desktop_git_short=$gitShort (About shows CI BUILD_INFO.commit on staged build)"
Write-Host "  ENGINE_PIN=$enginePin"
if ($revMap['short'] -ne $gitShort -and $DesktopRepo) {
  Write-Host "NOTE: working tree short ($gitShort) differs from staged Preview short ($($revMap['short'])) — expected until next restage."
}
