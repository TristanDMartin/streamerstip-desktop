#!/usr/bin/env bash
set -euo pipefail

BINARY="${BINARY:-/Users/tristanmartin/Projects/streamerstip-desktop-preview-b832/src-tauri/target/debug/tippy-desktop}"
DATA_DIR="${TIPPY_DATA_DIR:-$HOME/Library/Application Support/com.streamerstip.desktop}"
PROJECT_ID="${PROJECT_ID:-proj_3e152bd22a9c4d5c991c1de0a2c9a15a}"
OUT_DIR="${OUT_DIR:-$HOME/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-a66b173d-b85b-4d96-bac0-47d1fc41d1b3/files/media/macos-media}"

mkdir -p "$OUT_DIR"
LOG_EXCERPT="$OUT_DIR/recovery-preview-log-excerpt.txt"
DIAG_OUT="$OUT_DIR/recovery-playback-diagnostics.jsonl"
rm -f "$DATA_DIR/t1-open-project.txt" "$DATA_DIR/logs/playback-diagnostics.jsonl" 2>/dev/null || true

export TIPPY_T1_AUTOMATION=1
export TIPPY_DATA_DIR="$DATA_DIR"
export TIPPY_SAFE_STARTUP=1

for pid in $(pgrep -x tippy-desktop 2>/dev/null || true); do
  kill -TERM "$pid" 2>/dev/null || true
done
sleep 2

"$BINARY" >>"$DATA_DIR/logs/tippy-preview-debug.log" 2>&1 &
APP_PID=$!
cleanup() {
  if kill -0 "$APP_PID" 2>/dev/null; then
    kill -TERM "$APP_PID" 2>/dev/null || true
    wait "$APP_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT

sleep 4
printf '%s' "$PROJECT_ID" >"$DATA_DIR/t1-open-project.txt"
sleep 6
osascript <<'APPLESCRIPT' 2>/dev/null || true
tell application "System Events"
  repeat with proc in (every process whose unix id is not 0)
    if name of proc is "tippy-desktop" then
      set frontmost of proc to true
      exit repeat
    end if
  end repeat
end tell
APPLESCRIPT
sleep 2

screencapture -x "$OUT_DIR/recovery-t3-open.png"
/usr/local/bin/cliclick kp:space
sleep 10
screencapture -x "$OUT_DIR/recovery-t3-playing.png"
/usr/local/bin/cliclick kp:space
sleep 1
screencapture -x "$OUT_DIR/recovery-t3-paused.png"
/usr/local/bin/cliclick kp:arrow-right kp:arrow-right kp:arrow-right
sleep 1
screencapture -x "$OUT_DIR/recovery-t3-scrubbed.png"

kill -TERM "$APP_PID" 2>/dev/null || true
wait "$APP_PID" 2>/dev/null || true
trap - EXIT
sleep 3

"$BINARY" >>"$DATA_DIR/logs/tippy-preview-debug.log" 2>&1 &
APP_PID=$!
trap cleanup EXIT
sleep 4
printf '%s' "$PROJECT_ID" >"$DATA_DIR/t1-open-project.txt"
sleep 6
screencapture -x "$OUT_DIR/recovery-t3-reopen.png"
kill -TERM "$APP_PID" 2>/dev/null || true
wait "$APP_PID" 2>/dev/null || true
trap - EXIT

if [[ -f "$DATA_DIR/logs/playback-diagnostics.jsonl" ]]; then
  cp "$DATA_DIR/logs/playback-diagnostics.jsonl" "$DIAG_OUT"
fi
{
  echo "# PR #28 playback recovery $(date '+%Y-%m-%d %H:%M:%S %Z')"
  echo "Binary: $BINARY"
  echo "SHA-256: $(shasum -a 256 "$BINARY" | awk '{print $1}')"
  echo "Git: $(cd "$(dirname "$BINARY")/../../.." && git rev-parse HEAD 2>/dev/null || echo unknown)"
  echo "Project: $PROJECT_ID"
  tail -n 40 "$DATA_DIR/logs/tippy-preview-debug.log" 2>/dev/null || true
} >"$LOG_EXCERPT"

echo "Wrote captures and logs under $OUT_DIR"