# Windows recovery diagnostics (Tippy Studio P0)

Use this only when the Windows PC can power on and collect evidence.
Do not stress a machine that already failed. Tippy intensive processing stays disabled until diagnostics are reviewed.

## Safety rules

- Do not relaunch Tippy Studio for heavy analysis, transcription, or rendering yet.
- Prefer `scripts/windows/launch-safe-recovery.ps1` if a smoke launch is required.
- Preserve original recordings and Tippy project folders.
- Do not remotely restart the PC from another machine as part of this procedure.

## Collect these artifacts

1. **Event Viewer → Windows Logs → System**
   - Filter for `Kernel-Power`, unexpected shutdowns, and Display / GPU driver errors.
   - Export the filtered view as EVTX or CSV.
2. **Event Viewer → Windows Logs → Application**
   - Look for Tippy / `tippy-desktop` / `tippy-studio-founder` Application Error / AppHang entries.
3. **Reliability Monitor** (`perfmon /rel`)
   - Screenshot the day of the incident and export the reliability history if available.
4. **WHEA / hardware errors**
   - System log source `WHEA-Logger` or Event ID patterns for corrected/uncorrected hardware errors.
5. **GPU driver failures**
   - Display driver crashed / recovered (`Timeout Detection and Recovery`), NVIDIA / AMD / Intel adapter resets.
6. **Crash dumps**
   - `%LOCALAPPDATA%\CrashDumps\`
   - `%SystemRoot%\Minidump\` and `MEMORY.DMP` if present (copy only; do not analyze on failing hardware under load).
7. **Tippy application logs**
   - Founder profile: `%LOCALAPPDATA%\Tippy Studio Founder\logs\`
   - Safe recovery profile: `%LOCALAPPDATA%\Tippy Studio Safe Recovery\logs\`
   - Include `tippy.log` and `resource-monitor.jsonl` when present.
8. **Resource-usage evidence**
   - Any Task Manager / Performance Monitor captures from the session if they exist.
   - Note whether OBS was streaming or recording when Tippy was open.

## After collection

1. Review the artifacts before any Tippy stress test.
2. Launch only with `launch-safe-recovery.ps1`.
3. Confirm recovery mode: interrupted jobs stay paused until manual Resume.
4. Keep Resource profile on **Lightweight** or **Automatic** (Automatic becomes Lightweight while OBS streams/records).
5. Native Windows testing must remain incremental. Never force High Performance on unrecovered hardware.

## Desktop recovery semantics (code)

- Interrupted `Running` jobs become `Paused` and require manual Resume.
- Queued/ready work is also paused after restart so Tippy does not auto-resume intensive processing.
- Startup no longer kicks every recovered project.
- Critical pressure (`critical_cpu` / `critical_memory` / `critical_vram`) keeps scheduling suspended through the existing cooldown.
