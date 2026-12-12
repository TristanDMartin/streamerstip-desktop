#!/usr/bin/env bash
# Launch the Tippy development binary on macOS with an isolated data dir.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
EXE="${TIPPY_EXE:-$ROOT/src-tauri/target/debug/tippy-desktop}"
DIST_INDEX="$ROOT/dist/index.html"
DATA_DIR="${TIPPY_DATA_DIR:-$HOME/Library/Application Support/Tippy Studio Dev}"
SCANNER_ROOT="${TIPPY_STREAMERSTIP_REACT_ROOT:-$(cd "$ROOT/.." && pwd)/tippy-vod-codex-integration}"

if [[ ! -f "$DIST_INDEX" ]]; then
  echo "Missing bundled frontend ($DIST_INDEX). Run: npm run build && cargo build --manifest-path src-tauri/Cargo.toml" >&2
  exit 1
fi
if [[ ! -x "$EXE" ]]; then
  echo "Build tippy-desktop first (npm run build && cargo build --manifest-path src-tauri/Cargo.toml)." >&2
  exit 1
fi
if [[ "$DATA_DIR" == *"Tippy Studio Founder"* ]]; then
  echo "Development launches must not use the Founder profile." >&2
  exit 1
fi

mkdir -p "$DATA_DIR"
export TIPPY_DATA_DIR="$DATA_DIR"
export TIPPY_STREAMERSTIP_REACT_ROOT="$SCANNER_ROOT"
export TIPPY_ALLOW_AUTOMATION_RESTART="${TIPPY_ALLOW_AUTOMATION_RESTART:-0}"
export HF_HUB_OFFLINE=1
export TRANSFORMERS_OFFLINE=1

echo "Launching Tippy DEVELOPMENT build"
echo "  exe=$EXE"
echo "  TIPPY_DATA_DIR=$DATA_DIR"
exec "$EXE"
