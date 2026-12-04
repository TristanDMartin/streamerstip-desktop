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
| 10 | Live gameplay capture and OBS | `blocked` (OBS WebSocket `server_enabled: false`; OBS not running) | Capture path + StreamReady-aligned readiness + adaptive chat/audio/manual/queue exist. Real playable acceptance pending |
| 11 | StreamersTip ecosystem integration | `not_started` | Account seam only. Planner placeholder |
| 12 | Installation and first-run | `not_started` | Unsigned CI builds exist. Not a creator installer |
| 13 | Product acceptance, competitive validation and beta | `not_started` | Release **NO-GO** |

Next: support additional picture and audio layers through the existing Director and verify export reliability. Real gameplay quality requires the existing independent blind review on fresh authorized footage.

## Completion program (overlay — does not replace founder phases)

Unified intelligence and product completion track from 2026-12-03. Preserve Tippy AI identity, one Tauri app, one canonical intelligence pipeline, one shared highlight contract, one Intelligent Director, one media library, one approval system, and one consumer install. Do not create separate apps or duplicate pipelines. Work stays local unless separately authorized. Release remains NO-GO until product acceptance is complete.

Bases confirmed on this workstation: desktop `codex/phase08-product-integration` @ `4f2b04b`; shared scanner/Director `codex/tippy-vod-integration` @ `5660f4d7` (streamerstipReact worktree).

| Completion | Name | Status | Maps onto founder | Depends on |
| --- | --- | --- | --- | --- |
| 0 | Integration audit | `accepted` (architecture + dependency map verified 2026-12-03) | 00 accuracy | Inspect-only; no rebuild |
| 1 | Lightweight live clipping | `blocked` (OBS WebSocket disabled / not running on this PC) | 10 | Software path implemented locally; playable real-OBS acceptance pending |
| 2 | Lightweight recording analysis | `accepted` (2026-12-03 measured nomination) | 08 nomination | tippy-vod `nominate` / live `--lightweight`; see ACCEPTANCE_TESTS |
| 3 | Advanced local intelligence | `engineering_accepted` (2026-12-03); GUI playback session partial | 08 residual + 09 | Director mp4s + library rows; see ACCEPTANCE_TESTS / phase3 report |
| 4 | Claude integration | `in_progress` | 11 AI gateway | Auth/entitlements; mocked first; live API gated |
| 5 | Unified intelligence routing | `not_started` | 08 routing | Phases 2–4 pieces; offline fallback without Claude |
| 6 | Intelligent Director | `in_progress` (shared Director wired; auto-framing open) | 06 + 06A | Highlight contract + tippy-vod Director |
| 7 | Creator experience | `in_progress` (local Approvals/AI Highlights exist) | 07 + library + 11 seam | Phases 2/3/6 outputs in catalog |
| 8 | Multi-category acceptance | `not_started` | 09 + 13 quality | Phases 3/6/7; diverse authorized media |
| 9 | Competitive validation | `not_started` | 13 | Phase 8; competitor uploads separately authorized |
| 10 | Final packaging | `not_started` | 12 | Engine/Director/StreamReady ready for clean install |

Canonical paths (detail in `ARCHITECTURE.md`): live OBS clip → library; recording → scanner `job` → encounters → Approvals/AI Highlights → `desktopDirector.ts`; editor → `desktopAssembly.ts`. Rust Moment Scout/Shorts remain legacy prototype and must not grow a second Director.
