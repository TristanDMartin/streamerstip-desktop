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
