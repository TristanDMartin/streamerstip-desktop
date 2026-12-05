[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$desktop = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $desktop
Write-Host 'Building bundled frontend (no Vite dependency at runtime)...'
npm run build
if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' }
Write-Host 'Building Tippy with custom-protocol (embedded dist)...'
Push-Location (Join-Path $desktop 'src-tauri')
cargo +1.91.0 build --features custom-protocol
if ($LASTEXITCODE -ne 0) { throw 'Rust build failed.' }
Pop-Location
$src = Join-Path $desktop 'src-tauri\target\debug\tippy-desktop.exe'
$founderDir = Join-Path $desktop 'src-tauri\target\founder'
New-Item -ItemType Directory -Force -Path $founderDir | Out-Null
$dst = Join-Path $founderDir 'tippy-studio-founder.exe'
Copy-Item -LiteralPath $src -Destination $dst -Force
Write-Host "Founder executable ready: $dst"
Write-Host 'Launch with: powershell -File scripts\windows\launch-founder.ps1'
