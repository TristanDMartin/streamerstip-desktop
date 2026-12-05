# Decisions

## ADR-001 — Tauri, not a Node companion

OBS capture lives in this Tauri 2 app. The unsigned Node companion draft was withdrawn. Capture uses `obs-websocket-js` in the webview; file stats and the optional chat port live in Rust. No second app. Full text: `docs/ADR-001-desktop-stack.md`.

## Local-first

Default privacy is Local First. Cloud model routes are refused. `desktopCloudRender` and related flags default false. No paid APIs from this repo.

## Encode path: mpeg4 / aac, not libx264

System `ffmpeg` / `ffprobe`. Built-in MPEG-4 Part 2 + native AAC. This crate does not vendor FFmpeg and does not pass `--enable-gpl`. See README.

## No cloud models

Interfaces exist (`src-tauri/src/ai.rs`). They do not call a network. Whisper is local `whisper-cli` if present. Scout is heuristic on the local transcript.

## Clip contracts vendored

`contracts/` is a copy of `tippy.contract-fixtures.v1` from `streamerstipReact`. Desktop does not import that package. Path B/C editing requires an unrevoked `local_edit` grant.

## VOD sidecar flag off

`desktopVodIntelligence` / `desktop_vod_intelligence` defaults false. Scanner CLI is not in this repo. Do not spawn it in CI.

## React repo path

`TIPPY_STREAMERSTIP_REACT_ROOT` (env) or `streamerstipReactRoot` in `flags.json` resolves `…/services/tippy-vod-scanner/src/cli.ts`.

Completion-program bases (verified 2026-12-03 on this workstation):

- Desktop: `codex/phase08-product-integration` @ `4f2b04b` (`E:\streamerstip-desktop-codex`)
- Shared scanner/Director: `codex/tippy-vod-integration` @ `5660f4d7` (`E:\tippy-vod-codex-integration`, streamerstipReact worktree)

Related worktree `E:\tippy-vod-scanner-fcb2` on `cursor/tippy-vod-scanner-fcb2` remains available but is not the completion-program base. Remote `codex/tippy-vod-integration` on the **desktop** GitHub repo is not required (scanner lives in streamerstipReact).

## Single renderer rule

Phase 06/06A export must use tippy-media (sidecar/shared package). Do not extend Rust FFmpeg as a second Director. In-shell Shorts/Scout stay Rust today (PARTIAL vertical).

## Compatibility matrix

See `docs/INTEGRATION_COMPATIBILITY.md` and the table in `ARCHITECTURE.md`.

## StreamReady readiness (no second app)

Tippy Capture integrates StreamReady-aligned finding statuses (PASS/WARN/FAIL/NOT_TESTED/UNSUPPORTED) from the `TristanDMartin/Streamready` contracts (GitHub-inspected 2026-12-03). Tippy does not launch StreamReady as a second desktop app, does not send StartStream/StopStream/StartRecord/StopRecord, and treats Instant Replay as required for live clipping (`usesInstantReplay: true`).

## Storage

JSON project store + `library.json`. No SQLite in this phase. Atomic writes follow `src-tauri/src/atomic.rs`.

## Integration branch

Work lands on `cursor/obs-replay-prototype-a23e` (or a feature branch off it). Do not merge to `main`.
