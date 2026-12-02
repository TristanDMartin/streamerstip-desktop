# Roadmap

## Product consolidation

Tippy Studio, powered by StreamersTip, is the sole creator application. Keep the existing Tauri design and one persistent media library. The scanner and tippy-media stay in the separate StreamersTip React repository as shared services. The Intelligent Director remains the canonical renderer. Keep the legacy interface and artifacts until verified parity and migration, then mark that interface deprecated.

Use the feature-parity checklist in TASKS.md to track the remaining work. Phase 04 follows Windows acceptance of Phases 01–03. Phase 06A remains mandatory for creator-ready layouts, automatic and manual webcam placement, gameplay reframing, caption safe zones and reusable profiles. Phase 12 delivers one installation with the engine, Director and dependencies bundled or securely provisioned.

Founder producer phases **00–13**, plus **06A** immediately after 06. Status: `not_started` | `in_progress` | `blocked` | `accepted`.

Phase **00 is accepted** (the 10 recon files). Product phases **01–13**: **0 accepted**. **06A** is extra and not accepted.

Existing prototype work on `cursor/obs-replay-prototype-a23e` is **incomplete infrastructure**. It is credited under the matching **founder** phase. It does not accept that phase. Do not remap founder numbers.

| Phase | Name | Status | Infra already in this repo |
| --- | --- | --- | --- |
| 00 | Project consolidation / documentation | `accepted` | Ten recon files + README pointer |
| 01 | Professional media management | `in_progress` | `library.json` + `LibraryView`. Drag-drop in this slice. Not accepted |
| 02 | Professional application interface | `not_started` | Comfort-glass exists. Nav is still Home / Projects / Capture / Library, with Review / Planner / Analytics / Brand placeholders. Not the founder nav |
| 03 | Video libraries and playback | `not_started` | Nested folders exist. No dimension-driven Vertical/Horizontal libraries, no portrait gallery |
| 04 | Professional timeline editor | `not_started` | Thin editor exists. **Not** complete |
| 05 | Professional editing tools | `not_started` | Captions / layout / audio inspector incomplete. Whisper optional. 200ms caption sync is a **target**, not a result |
| 06 | Intelligent Director and export | `not_started` | Shorts export exists. No Director renderer in this repo |
| 06A | Professional vertical composition and intelligent auto-reframing | `in_progress` | Shared Director layouts, manual crops, source-aware profiles, safe fallback and rendered preview. Reliable automatic webcam detection and creator footage acceptance remain open. |
| 07 | Detailed AI Highlights experience | `not_started` | Moment Scout exists. No evidence workspace |
| 08 | Processing engine and reliability | `in_progress` | Partial scanner reliability validated at `abe7b2ef`. Tauri bridge wired. Windows acceptance pending. |
| 09 | Gameplay and editorial intelligence quality | `blocked` | No independent annotations / held-out recordings in this session |
| 10 | Live gameplay capture and OBS | `blocked` (real-OBS hardware) | Code + mock tests exist. VOD sidecar flag off |
| 11 | StreamersTip ecosystem integration | `not_started` | Account seam only. Planner placeholder |
| 12 | Installation and first-run | `not_started` | Unsigned CI builds exist. Not a creator installer |
| 13 | Product acceptance, competitive validation and beta | `not_started` | Release **NO-GO** |

Next: runtime library pass, then Phase 02 only when 01 is ready for operator review. Do not skip to editor or models.
