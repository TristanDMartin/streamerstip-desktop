# Roadmap

## Product consolidation

Apply the adaptive media workspace requirements in DESIGN_SYSTEM.md, PRODUCT_SPEC.md and ACCEPTANCE_TESTS.md to all remaining phases.

Tippy Studio, powered by StreamersTip, is the sole creator application. Keep the existing Tauri design and one persistent media library. The scanner and tippy-media stay in the separate StreamersTip React repository as shared services. The Intelligent Director remains the canonical renderer. Keep the legacy interface and artifacts until verified parity and migration, then mark that interface deprecated.

Use the feature-parity checklist in TASKS.md to track the remaining work. Phase 04 follows Windows acceptance of Phases 01–03. Phase 06A remains mandatory for creator-ready layouts, automatic and manual webcam placement, gameplay reframing, caption safe zones and reusable profiles. Phase 12 delivers one installation with the engine, Director and dependencies bundled or securely provisioned.

Founder producer phases **00–13**, plus **06A** immediately after 06. Status: `not_started` | `in_progress` | `blocked` | `accepted`.

Phase **00 is accepted** (the 10 recon files). Product phases **01–13**: **0 accepted**. **06A** is extra and not accepted.

Existing prototype work on `cursor/obs-replay-prototype-a23e` is **incomplete infrastructure**. It is credited under the matching **founder** phase. It does not accept that phase. Do not remap founder numbers.

| Phase | Name | Status | Infra already in this repo |
| --- | --- | --- | --- |
| 00 | Project consolidation / documentation | `accepted` | Ten recon files + README pointer |
| 01 | Professional media management | `in_progress` | `library.json` + `LibraryView`. Drag-drop in this slice. Not accepted |
| 02 | Professional application interface | `in_progress` | Existing Studio shell, navigation and persistent light and dark themes validated on Windows. |
| 03 | Video libraries and playback | `in_progress` | Windows verified both orientations, source playback, thumbnails and automatic export indexing. |
| 04 | Professional timeline editor | `in_progress` | Windows validated source-backed editing, split, ripple delete, save/reopen and Director output on synthetic media. Full layer support remains open. |
| 05 | Professional editing tools | `in_progress` | Caption styling, output audio controls and timed text overlays render in Director. Independent video/audio layers and transitions remain open. |
| 06 | Intelligent Director and export | `in_progress` | Shared Director rendered the edited timeline and indexed both export orientations in Windows. |
| 06A | Professional vertical composition and intelligent auto-reframing | `in_progress` | Shared Director layouts, manual crops, source-aware profiles, safe fallback and rendered preview. Reliable automatic webcam detection and creator footage acceptance remain open. |
| 07 | Detailed AI Highlights experience | `in_progress` | Cached evidence, boundary edits, feedback and editor handoff verified on Windows. |
| 08 | Processing engine and reliability | `in_progress` | Partial scanner reliability validated at `abe7b2ef`. Tauri bridge wired. Windows acceptance pending. |
| 09 | Gameplay and editorial intelligence quality | `blocked` | No independent annotations / held-out recordings in this session |
| 10 | Live gameplay capture and OBS | `blocked` (real-OBS hardware) | Code + mock tests exist. VOD sidecar flag off |
| 11 | StreamersTip ecosystem integration | `not_started` | Account seam only. Planner placeholder |
| 12 | Installation and first-run | `not_started` | Unsigned CI builds exist. Not a creator installer |
| 13 | Product acceptance, competitive validation and beta | `not_started` | Release **NO-GO** |

Next: support additional picture and audio layers through the existing Director and verify export reliability. Real gameplay quality requires the existing independent blind review on fresh authorized footage.
