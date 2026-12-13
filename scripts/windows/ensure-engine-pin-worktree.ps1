# Ensure a clean DETACHED worktree at the exact ENGINE_PIN SHA.
# Runners must point TIPPY_STREAMERSTIP_REACT_ROOT here so inspect_git_head reads a SHA HEAD.
param(
  [string]$PinWorktree = 'E:\streamerstipReact-df86e-pin',
  [string]$MainRepo = 'E:\streamerstipReact'
)
$ErrorActionPreference = 'Stop'
$pinMd = Join-Path $PSScriptRoot '..\..\ENGINE_PIN.md'
if (-not (Test-Path $pinMd)) { $pinMd = Join-Path (Split-Path $PSScriptRoot -Parent) 'ENGINE_PIN.md' }
$raw = Get-Content -Raw $pinMd
if ($raw -notmatch '`([0-9a-f]{40})`') { throw "ENGINE_PIN.md missing 40-char SHA" }
$expected = $Matches[1].ToLowerInvariant()
Write-Host "ENGINE_PIN=$expected"

if (-not (Test-Path $MainRepo)) { throw "Main repo missing: $MainRepo" }

git -C $MainRepo fetch origin --quiet 2>$null
$existing = git -C $MainRepo worktree list --porcelain 2>$null
if (Test-Path $PinWorktree) {
  $head = git -C $PinWorktree rev-parse HEAD 2>$null
  $branch = git -C $PinWorktree symbolic-ref -q HEAD 2>$null
  if ($head -eq $expected -and -not $branch) {
    Write-Host "OK detached pin worktree $PinWorktree @ $head"
    exit 0
  }
  Write-Host "Recreating pin worktree (head=$head branch=$branch)"
  git -C $MainRepo worktree remove --force $PinWorktree 2>$null
  if (Test-Path $PinWorktree) { Remove-Item -Recurse -Force $PinWorktree }
}

git -C $MainRepo worktree add --detach $PinWorktree $expected
$actual = git -C $PinWorktree rev-parse HEAD
if ($actual -ne $expected) { throw "Pin worktree HEAD $actual != $expected" }
$sym = git -C $PinWorktree symbolic-ref -q HEAD 2>$null
if ($sym) { throw "Pin worktree must be detached; got $sym" }
Write-Host "Created detached pin worktree $PinWorktree @ $actual"
Write-Host "Set TIPPY_STREAMERSTIP_REACT_ROOT=$PinWorktree"
