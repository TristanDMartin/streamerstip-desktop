#!/usr/bin/env bash
# Conservative Tippy Studio launch for post-incident macOS recovery.
# Does not stress the machine. Disables intensive automatic processing at startup.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
EXE="${TIPPY_EXE:-}"
if [[ -z "$EXE" ]]; then
  for candidate in \
    "$ROOT/src-tauri/target/release/tippy-desktop" \
    "$ROOT/src-tauri/target/debug/tippy-desktop" \
    "$ROOT/src-tauri/target/release/bundle/macos/Tippy Desktop.app/Contents/MacOS/tippy-desktop"
  do
    if [[ -x "$candidate" ]]; then
      EXE="$candidate"
      break
    fi
  done
fi
if [[ -z "${EXE:-}" || ! -x "$EXE" ]]; then
  echo "No Tippy executable found. Build the release or debug binary first." >&2
  exit 1
fi

DATA_DIR="${TIPPY_DATA_DIR:-$HOME/Library/Application Support/Tippy Studio Safe Recovery}"
mkdir -p "$DATA_DIR"

export TIPPY_SAFE_STARTUP=1
export TIPPY_RESOURCE_PROFILE=lightweight
export TIPPY_PARALLEL_LIMIT=1
export TIPPY_FFMPEG_THREADS=1
export TIPPY_DATA_DIR="$DATA_DIR"
unset TIPPY_ALLOW_AUTOMATION_RESTART || true

echo "Launching Tippy in safe recovery mode."
echo "Profile: Lightweight · parallel=1 · ffmpeg threads=1 · VOD intelligence off"
echo "Data: $DATA_DIR"
echo "Do not run heavy analysis or render jobs until diagnostics are reviewed."
exec "$EXE"
