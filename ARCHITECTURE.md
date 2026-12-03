# Architecture

## Stack

Tauri 2 + React/TypeScript webview + Rust service. One window. One renderer. See `docs/ADR-001-desktop-stack.md`.

There is no Node companion, no Electron app, and no second desktop process for OBS.

## Ownership

| Surface | Where it lives |
| --- | --- |
| Desktop app | this repo (`TristanDMartin/streamerstip-desktop`) |
| Website | `streamerstipReact` (separate) |
| Flutter / mobile | separate |
| Marketing site | `streamerstip` / splash repo (separate) |

Do not edit those repos from a desktop slice unless the operator names them.

## Shared contracts

Clip-path and consent fixtures are **vendored** in `contracts/` (`tippy.contract-fixtures.v1`). They are a copy. Do not “fix” fixture JSON to match desktop. Desktop mirrors types in `src/obs/captureContracts.ts`.

## VOD scanner

Not in this repo. Sidecar is `services/tippy-vod-scanner` on `streamerstipReact`. Desktop may spawn it only when `desktopVodIntelligence` is true (default **false**). Rust `sidecar.rs` starts `node` + an absolute `cli.ts` path. Cancel is `sidecar_cancel`. Publish stays refused.

Root path: `TIPPY_STREAMERSTIP_REACT_ROOT` or `flags.json` → `streamerstipReactRoot`. See `docs/INTEGRATION_COMPATIBILITY.md`.

## Integration compatibility (summary)

| Area | Verdict |
| --- | --- |
| Contract fixtures | PASS |
| VOD sidecar (flag + path) | PASS |
| Director via `edit` | PASS (React repo) |
| Rust Shorts 9:16 | PARTIAL (center crop) |
| SigLIP / Qwen / OCR | NOT in desktop |
| Editorial tiers in Library | NOT yet |

## Storage

No SQLite today.

- `{TIPPY_DATA_DIR or OS app data}/projects/<id>/project.json` — atomic write, snapshots, launch recovery (`src-tauri/src/project.rs`, `atomic.rs`)
- `account.json` — one local owner id
- `flags.json` — feature flags, all off by default
- `cost-meter.json`, `logs/`
- `library.json` — library catalog (Phase 01)

Library records folders, items, and folder memberships. Adding to a folder does not copy video files.

## Process layout

```
React (src/)  --invoke-->  Rust (src-tauri/src/lib.rs)
                               project / library / jobs / media / obs_local
FFmpeg/ffprobe on PATH
whisper-cli optional
OBS WebSocket 127.0.0.1:4455
preview HTTP 127.0.0.1 (proxy files; WebKit cannot use asset://)
```

Media engine: system FFmpeg, `mpeg4` + native `aac`, not `libx264`, not a vendored GPL build.

## UI shell

Comfort-glass in `src/styles.css`. Nav today: Home, Projects, Capture, Create, Review, Planner, Analytics, Library, Brand Kit. Library is a real view. Review / Planner / Analytics / Brand Kit are empty destinations. Founder Phase 02 is Professional application interface — not started; do not rip out Home / Projects / Capture until that phase.

## Local highlight approval records

The native library stores an optional encounter decision beside the canonical encounter. The record contains an approved or rejected decision, selected editorial version when present, the source range reviewed, and a decision timestamp. Restoring a clip to the queue clears that decision. The approved library view uses the saved range. Review has no publication side effect. A future authorized synchronization should use the scoped canonical encounter identity and preserve decision/bounds semantics without exposing a local filesystem path.

## Canonical execution paths (Phase 0 verified)

One Tippy AI product surface. Shared scanner and Director stay in streamerstipReact (`services/tippy-vod-scanner`, `services/tippy-media`). Desktop owns the shell, library, capture, approvals, and spawn bridge.

1. **Live clip** — Capture → OBS WebSocket replay save → inventory + consent → library item → optional later analyze/Director.
2. **Recording analysis (canonical)** — explicit local consent → `node …/tippy-vod-scanner/src/cli.ts job` (VodPanel / sidecar) → job cache + library encounters → AI Highlights / Approvals → `desktopDirector.ts` export → library index.
3. **Studio timeline export** — editor sequence → Rust `export_assembly` → `desktopAssembly.ts` → indexed horizontal/vertical export.
4. **Legacy Scout/Shorts** — Rust `transcribe_media` / `scout_moments` / center-crop Shorts. Prototype only; do not extend as a second intelligence or Director path.
5. **Optional Claude (future)** — authenticated StreamersTip AI gateway with bounded evidence packages; mocked first; live spend requires separate authorization.

## Dependency map (desktop ↔ tippy-vod)

```
Desktop Tauri
  ├── TIPPY_STREAMERSTIP_REACT_ROOT / flags.streamerstipReactRoot
  ├── sidecar → tippy-vod-scanner/src/cli.ts (authorize|scan|edit|job)
  ├── Director workers → desktopAssembly.ts / desktopDirector.ts
  ├── vendored contracts/ (tippy.contract-fixtures.v1 copy)
  └── system ffmpeg/ffprobe (+ optional whisper-cli)

tippy-vod (streamerstipReact worktree)
  ├── tippy-vod-scanner (discovery, editorial, Director workers)
  ├── tippy-media (createPipeline, layouts, captions, render queue)
  └── local providers/models

tippy-vod does not import desktop. Desktop does not vendor scanner/Director source;
it requires the checkout path or a packaged engine copy.
```

Workstation bases verified 2026-12-03 (America/New_York): desktop `E:\streamerstip-desktop-codex` @ `4f2b04b`; tippy-vod `E:\tippy-vod-codex-integration` @ `5660f4d7`.

## Duplicate paths (do not rebuild)

| Path | Keep? | Notes |
| --- | --- | --- |
| Scanner `job` + library encounters | Yes | Canonical recording intelligence |
| `desktopDirector` / `desktopAssembly` / tippy-media `edit` | Yes | Canonical composition |
| OBS Path B inventory | Yes | Live capture without forcing full analysis |
| Rust Moment Scout + Shorts center crop | Legacy only | Do not grow a second renderer |

## Completion overlay

Completion Phases 0–10 map onto founder 00–13/06A in `ROADMAP.md`. Phase 0 acceptance is the verified architecture and dependency map in this file plus `ACCEPTANCE_TESTS.md`.
