# Known issues

Production **NO-GO**. Unsigned. Real OBS not proven. Identity contract missing. Cloud publish refused.

## Placeholders

Nav destinations that are empty: **Review**, **Planner**, **Analytics**, **Brand Kit**. Library is no longer a placeholder.

## Trash / recordings

There was no trash before Phase 01. Original source recordings still cannot be permanently deleted. Folder delete never removes source files. There is still no OS trash integration.

## Models not in this repo

No **SigLIP**, **Qwen**, or **OCR** weights inside the desktop crate. Local Moment Scout is transcript heuristics. Whisper.cpp is **optional**; without `whisper-cli` and a ggml model, the legacy Scout path fails closed and the rest of import continues. The **canonical Director** and scanner providers live in the tippy-vod checkout (`desktopDirector.ts` / `desktopAssembly.ts` + tippy-media); desktop spawns them when the React root is configured and `desktopVodIntelligence` is enabled.

## OBS

Capture is implemented against a mock WebSocket in Vitest. On this Gaming PC (2026-12-03): OBS Studio is installed, the process is not running, and obs-websocket has `server_enabled: false`, so Completion Phase 1 live playable-clip acceptance is **BLOCKED**. Do not flip that setting from an agent session without creator consent. Chat replay and VOD intelligence flags stay off by default. StreamReady is not checked out at `E:\Streamready`; Tippy embeds aligned readiness findings only.

## Rust toolchain

Tauri 2.12 crates need rustc **1.90+**. Some dependency graphs need **edition 2024**, which needs **Rust 1.91**. Default rustup on this agent was `1.83.0`. The green run used `RUSTUP_TOOLCHAIN=1.91.0` / `cargo +1.91.0`. `npm run check` without 1.91 on PATH is not the same result. Do not treat an old-cargo compile error as a product failure.

`Cargo.toml` `rust-version` is still `1.77.2` and is not enough.

## Builds

Unsigned Mac / Windows / Linux packages exist as a workflow (PR 7). Apple/Windows certificates are not in this project. Do not buy one for a spike.

## Other

- `apt` `fuse3` / `xdg-desktop-portal` configure failures on some agents do not block `cargo test`.
- Preview needs `gstreamer1.0-libav` on Ubuntu for mpeg4/aac in WebKit.
- Account label remains “Waiting for the shared StreamersTip identity contract.”
- `desktopAutoReframe` is false; face tracking is refused under Local First.

The Windows integration workstation has Rust/Cargo 1.100.1, MSVC 14.44.35207 and Windows SDK 10.0.26100.0. Native Tauri debug build and launch passed. Explorer drag-and-drop and theme switching passed on synthetic media. Real gameplay acceptance remains open.

## 2026-12-14 Windows PR #39

PERF-001 OPEN. Five-minute full-file preparation took 20.715 s against ~1.6 s prior baseline. Bounded preview transitions and eviction unverified. Frozen PR #39 requests session authorization before watchdog telemetry exists. Offline fix awaits separate runtime validation. Release CRITICAL NO-GO.

## Windows PG2 2026-12-14

PERF-001 OPEN. The frozen engine uses an invalid Whisper token field. Ordinary checkpoint continuation skips the failed provider stages. The separate correction needs native validation. Release CRITICAL NO-GO.

## Phase 2.1
PERF-001 OPEN. Native private memory attribution pending a bounded authorized run. Standalone monitor compiled and tested. Full Cargo/Tauri dependency build and integration tests deferred to avoid an intensive build during founder testing. No native performance acceptance or multi-hour clearance.

PERF-001 remains open. Native memory Normal alone cannot clear CPU policy holds. Historical records lack raw CPU values and proof of worker suspension. No optimized promotion.

- Phase 2.5 replay found 3/3 development references but recommended 0/3. All three candidate endings were early. Historical GPU holds lack raw crossing evidence. PERF-001 OPEN. Release CRITICAL NO-GO.

- Phase 2.6 provisional review cuts remain unverified. Missing outcomes prevent recommendation.

- P0 vertical composition remains open. Phase 2.7 used Full Source / Fit. Webcam extraction and preview equivalence are unaccepted. PERF-001 OPEN. Release CRITICAL NO-GO.
