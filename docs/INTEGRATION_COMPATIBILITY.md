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

**Browse Files / New Project scout path (T3 audit):** `import_video` → `plan_import` → `transcribe_media` + `scout_moments` → `crate::scout::rank_moments`. That Rust scout builds speech windows from Whisper segments, scores lexical hook/emotion/clarity/payoff/pacing/context, and never calls `tippy-vod-scanner` (`localIntelligence`, `editorialAssessment`, `temporalEvidence`, visual nominate, `assessEditorial` quick/social/full). When `desktop_vod_intelligence` is **true**, Browse import **removes** `transcribe_media` / `scout_moments` from the plan; Capture VOD sidecar is the only wired scanner path. Do not grow a second intelligence engine in Rust — wire Browse to the existing scanner checkout when authorized.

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

This is a bridge to the existing engine. Scanner job reports remain in the chosen work folder. The Tauri bridge indexes completed manifests when the source identity, owner and audio track match. Library exports use the existing Director renderer and are indexed with probed orientation. Windows runtime acceptance is pending. No PowerShell shell code or additional model was copied into the product.


### Windows build gate

From an elevated PowerShell, run the setup script with Install to complete the MSVC C++ workload and Windows SDK. After installation, rerun it without Install. Pass MediaBin with the folder containing FFmpeg and ffprobe when they are not on PATH. From that same shell, use npm run check and npm run tauri dev with an isolated TIPPY_DATA_DIR for runtime acceptance.
