# Integration compatibility

This document is the desktop-side verdict for wiring **streamerstip-desktop** (Tauri shell) to **streamerstipReact** intelligence. Facts below were checked in this repo unless noted.

## Ownership

| Surface | Repository / path |
| --- | --- |
| Primary UI shell (Tauri 2 + React) | `TristanDMartin/streamerstip-desktop` (this repo) |
| VOD scanner CLI | `streamerstipReact` → `services/tippy-vod-scanner` |
| Director / layouts / captions / presets | `streamerstipReact` → `services/tippy-media` |
| Clip + sample contracts | Vendored `contracts/` + `src/obs/captureContracts.ts` |

## Integration branch line

GitHub remote `codex/tippy-vod-integration` on **streamerstip-desktop** returns **404** (verified 29 Nov 2026).

Canonical Codex integration line for scanner work: **`cursor/tippy-vod-scanner-fcb2`** on **streamerstipReact**, HEAD **`b0e60ac5`** (unless an operator names a local-only branch).

## VOD sidecar (wired)

When `desktopVodIntelligence` / `desktop_vod_intelligence` is **true** (default **false**):

- UI: `VodDesk` in `src/obs/vodDesk.ts`, panel in `src/views/VodPanel.tsx` (Capture).
- Spawn: `sidecar_start` → Rust `src-tauri/src/sidecar.rs` runs  
  `node --experimental-strip-types <absolute>/services/tippy-vod-scanner/src/cli.ts` with subcommands **`authorize` | `scan` | `edit` | `label` | `review`**.
- `edit` plans through `planEdit` → scanner `runEdits` → **`createPipeline` in tippy-media** (Director, layouts, captions, presets). Desktop does not embed Director.

Paths:

- Env: **`TIPPY_STREAMERSTIP_REACT_ROOT`** (example Windows: `D:\streamerstipReact`).
- Optional `flags.json`: **`streamerstipReactRoot`** (camelCase in file).
- Resolved in `app_meta` as `vodScannerCli`; `src/obs/sidecarPlan.ts` `resolveScannerCli()` builds the same suffix for the webview.

## In-shell gap (do not duplicate)

Shorts / Moment Scout in this repo use **Rust FFmpeg + optional `whisper-cli`** (`src-tauri/src/shorts.rs`, `scout.rs`, `media.rs`), **not** tippy-media Director.

**Browse Files / New Project (canonical wire):** When `desktop_vod_intelligence` is **true**, `import_video` (Browse, drag-and-drop, and any path that calls it — including OBS recording files imported into a project) uses `plan_import_canonical()` → `probe_media` + `create_thumbnail` + **`canonical_vod_job`**. That job spawns the existing scanner CLI `job` under Tippy Guard (`admit_media_spawn("sidecar_job")`, kill-job registration, emergency-stop tree kill), ingests Recommended / Needs Review / Rejected into the Clip Library, and maps Recommended + Needs Review into project moments (Rejected stay library-only). Rust `transcribe_media` / `scout_moments` are **not** enqueued — one pipeline, no duplicate ASR. When the flag is **false**, legacy `plan_import()` Scout remains. Readiness is exposed as `app_meta.canonicalIntelligence` (CLI + faster-whisper / OCR / vision Python + Director worker paths). Do not grow a second intelligence engine.

**Product rule:** Phase 06 / 06A export should route through tippy-media (sidecar or shared package). Do not grow a second renderer in Rust.

Rust vertical today: center crop only (`scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280` in `media.rs`).

## Compatibility verdict

| Area | Verdict | Notes |
| --- | --- | --- |
| Contract fixtures | **PASS** | `contracts/runner/run-fixtures.ts` (26 fixtures) |
| VOD scan/edit sidecar | **PASS** (when flag + absolute CLI path) | Flag off by default; `bad_cli` if path missing |
| Director render via `edit` | **PASS** (path exists in React repo) | Desktop spawns CLI only; render runs in scanner/media |
| Rust Shorts vertical | **PARTIAL** | Center crop 9:16 only; no subject tracking |
| SigLIP / Qwen / OCR | **NOT in desktop** | Consumed via scanner manifest when flag on |
| Editorial tiers | **Scanner manifest only** | Not surfaced in Library UI yet |

## Related docs

- `docs/INTEGRATION.md` — Capture / replay handoff
- `ARCHITECTURE.md` — storage and process layout
- `DECISIONS.md` — integration decisions matrix

## Local scanner job integration

Point `TIPPY_STREAMERSTIP_REACT_ROOT` (or `streamerstipReactRoot`) at a scanner checkout with `abe7b2ef` or a compatible descendant. Enable `desktopVodIntelligence` locally. Keep the existing scanner dependencies and cached models available. The VOD panel accepts one authorized local recording, an output folder outside the recording folder, and a zero-based audio track. Its Process or resume action uses the same scanner identity and checkpoints when the source and options are unchanged.

**Preview tippy-runtime provision (no new package manager):** `scripts/windows/provision-canonical-runtime.ps1` junctions approved `tippy-vod-tools` speech/OCR/vision venvs, Hugging Face hub caches, and the scanner engine into `tippy-runtime` (plus whisper via `provision-whisper-runtime.ps1`). Verify with `verify-canonical-clean-install.ps1` (import-only). Isolated Preview flag: `enable-preview-canonical-flag.ps1` / `launch-preview-canonical.ps1` writes `desktopVodIntelligence=true` only under `%LOCALAPPDATA%\Tippy Studio Preview Canonical`. Production flag default remains false.

**SAFE_STARTUP + session auth:** Keep `TIPPY_SAFE_STARTUP=1`. Canonical Browse requires process-local `TIPPY_CANONICAL_SESSION_AUTHORIZE=1`, which asks Tippy Guard to admit `canonical_session` (still subject to crash/emergency/High/Critical/resource limits). This never rewrites production `flags.json`. If authorization fails, Browse fails closed with the blocked reason — no silent Scout fallback. Preflight: `scripts/windows/preflight-canonical-t3.ps1` reads `canonical-preflight.json` (effective flags + selected engine) before any recording import.

This is a bridge to the existing engine. Scanner job reports remain in the chosen work folder. The Tauri bridge indexes completed manifests when the source identity, owner and audio track match. Library exports use the existing Director renderer and are indexed with probed orientation. Windows runtime acceptance is pending. No PowerShell shell code or additional model was copied into the product.


### Windows build gate

From an elevated PowerShell, run the setup script with Install to complete the MSVC C++ workload and Windows SDK. After installation, rerun it without Install. Pass MediaBin with the folder containing FFmpeg and ffprobe when they are not on PATH. From that same shell, use npm run check and npm run tauri dev with an isolated TIPPY_DATA_DIR for runtime acceptance.
