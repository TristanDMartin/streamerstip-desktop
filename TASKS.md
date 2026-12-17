# Tasks

Check only with evidence in this repo. `[x]` = present. `[ ]` = not done. Founder phase numbers only. Existing infra is credited; those phases stay unchecked as accepted.

## Phase 00 — Project consolidation / documentation

- [x] `AGENTS.md`
- [x] `PRODUCT_SPEC.md`
- [x] `ARCHITECTURE.md`
- [x] `DESIGN_SYSTEM.md`
- [x] `ROADMAP.md`
- [x] `TASKS.md`
- [x] `PROGRESS.md`
- [x] `ACCEPTANCE_TESTS.md`
- [x] `DECISIONS.md`
- [x] `KNOWN_ISSUES.md`
- [x] README pointer to AGENTS.md and ROADMAP.md
- [x] Existing docs kept: `README.md`, `docs/ADR-001-desktop-stack.md`, `docs/INTEGRATION.md`, `docs/TEST_REPORT.md`, `docs/WINDOWS_BUILD_AND_DEVICE_TEST.md`
- [x] Phase 00 accepted (docs)
- [x] Completion Phase 0 integration audit (2026-12-03): canonical paths + dependency map in `ARCHITECTURE.md` / `ROADMAP.md`; bases `4f2b04b` + `5660f4d7` verified

## Phase 01 — Professional media management

- [x] Atomic `library.json` catalog (`src-tauri/src/library.rs`)
- [x] Folders, items, memberships; add-to-folder does not copy files
- [x] Folder delete removes memberships only
- [x] Trash / restore
- [x] Permanent delete refuses originals; generated only + shared-reference check
- [x] Missing-file flag + relink
- [x] Duplicate path upserts the same item
- [x] Commands wired: list, create/rename/move/delete folder, add/remove membership, favorite, trash, restore, permanent delete, relink, search, index_project_media
- [x] Index on library list and after import/export jobs
- [x] `LibraryView` is the Library nav destination (not `EmptyDestinationView`)
- [x] Folder tree, create/rename, grid, search, sort, favorite, add open project media, trash, restore, path copy, missing badge
- [x] Empty / loading / error states
- [x] Vitest helpers + LibraryView smoke
- [x] Nested folder move (command + parent selector); cycle refused in Rust
- [x] Drag-and-drop items onto folders and folders onto folders (no file copy)
- [x] Multi-select, bulk favorite/trash/add-to-folder
- [x] `rename_library_item` + card UI
- [x] Favorites filter in toolbar
- [x] Read-only HTML5 video preview on cards when file exists
- [x] `docs/INTEGRATION_COMPATIBILITY.md` + react root env
- [x] `scripts/windows/phase-01-library-acceptance.ps1`
- [ ] Runtime library pass in `tauri dev` with a real recording
- [ ] Phase 01 accepted — **do not check**

## Phase 02 — Professional application interface

- [x] Comfort-glass shell exists — incomplete infra
- [x] Founder nav labels (`src/lib/nav.ts`; Overview, All Videos, Favorites, Trash, honest placeholders)
- [x] Home / Projects / Capture still routed (not removed)
- [ ] Phase 02 accepted — **do not check**

## Phase 03 — Video libraries and playback

- [x] `aspect` on library items from probe width/height
- [x] Horizontal / Vertical / Square smart views (toolbar + nav where wired)
- [x] Portrait gallery CSS (`.library-card.portrait`)
- [ ] Phase 03 accepted — **do not check**

## Phase 04 — Professional timeline editor

- [x] Thin timeline in `EditorBoard` — incomplete infra
- [x] Timestamped source frames, waveform, millisecond scrubbing, editable source in/out and persistent undo/redo. Windows verified Set In, undo, redo and reopen with synthetic media.
- [x] Single-source Video 1 edited playback, ripple delete, caption remap and canonical Director export. Windows synthetic middle-cut playback and export passed.
- [ ] Full editor acceptance, including multilayer picture/audio rendering.

## Phase 05 — Professional editing tools

- [x] Director caption font, color, safe-zone position, outline and shadow, plus source track, volume, mute and fades.
- [x] Timed text overlays render as a separate layer alongside captions and follow an edited timeline.
- [x] Independent camera over gameplay and a separate audio source mix with signed source offsets, camera crop/size/position/visibility, and independent gain, mute and fades. Composite workflow retained.
- [ ] Additional picture and audio tracks, logo layers and transitions in Director.
- [ ] Caption sync ≤ 200ms measured (target only today)
- [x] Optional local whisper path exists (`speech.rs`) — not Phase 05 complete

## Phase 06 — Intelligent Director and export

- [x] Draft Shorts export exists — incomplete infra
- [x] Shared Director renders the Studio assembly edit decision list and indexes exports by actual dimensions.
- [ ] Phase 06 accepted

## Phase 06A — Professional vertical composition and intelligent auto-reframing

- [x] Manual webcam and gameplay crops, stacked and floating layouts, gameplay-only and blurred options. Visually verified synthetic output frames.
- [x] Source dimensions gate saved crop reuse. Safe full-frame fallback and camera-aware caption safe zones.
- [x] Verify previously calibrated bordered webcam crops at matching resolution. A moved synthetic crop triggered the full-frame fallback on Windows.
- [ ] Discover an uncalibrated creator webcam, distinguish it from in-game faces, handle borderless and transient layout changes, and validate on real gameplay.
- [ ] Visual matrix in `ACCEPTANCE_TESTS.md`

## Phase 07 — Detailed AI Highlights experience

- [x] Local Moment Scout shortlist — incomplete infra
- [ ] Evidence workspace

## Phase 08 — Processing engine and reliability

- [x] Existing job infrastructure.
- [x] Partial Phase 08 reliability accepted from the isolated scanner branch at `abe7b2ef`. A synthetic desktop fixture exercised interruption at frame extraction, resume, process-level duplicate rejection, completed reuse, library population, and theme persistence.
- [x] Primary Tauri VOD panel can request the existing local scanner job at the configured checkout, with a selected audio track. The bridge keeps stage progress and cancellation available while processing.
- [x] Completed scanner manifests update canonical encounter records, source previews, editorial versions and available posters in the primary catalog. Explicit Director exports use the existing worker and probe dimensions before indexing.
- [x] Windows Tauri debug build and execution. The completed synthetic scanner cache produced a library encounter with its review explanation, and the existing Director rendered and indexed both orientations.
- [x] Native Windows Browse imported a synthetic video from the project screen.
- [ ] Cancellation/recovery at each expensive stage.
- [x] Studio Director cancellation and unexpected desktop exit during a render clean the fixture workers and partial files. Windows retry indexed one result and rejected an in-flight duplicate.
- [ ] Phase 08 accepted.

## Phase 09 — Gameplay and editorial intelligence quality

- [ ] Independent annotations / held-out recordings (**BLOCKED** this session)

## Phase 10 — Live gameplay capture and OBS

- [x] In-process OBS capture + mock tests
- [x] Windows authenticated to isolated OBS 32.0.4, started its replay buffer and saved one synthetic replay from a simulated local chat event.
- [x] Adaptive chat keyword/emote monitoring, event keywords, latency compensation, automatic clip queue, empty/inactive-chat support, and StreamReady-aligned readiness findings in Capture (completion Phase 1 software).
- [ ] Live Twitch chat, creator OBS setup, and real hardware capture acceptance.
- [ ] VOD sidecar on (`desktopVodIntelligence` default false)

## Completion Phase 1 — Lightweight live clipping

- [x] Inspect existing OBS capture; reuse TippyApp / CaptureView / obs_local chat port
- [x] Concrete acceptance criteria in `ACCEPTANCE_TESTS.md`
- [x] Real-time local chatbot ingest with adaptive keyword + emote detection
- [x] Event keywords configurable in Capture
- [x] Audio spike path retained (calibrate + enable)
- [x] Manual markers + global hotkey retained
- [x] OBS replay capture path retained
- [x] Latency compensation on clip windows
- [x] Deduplication (window + file keys + chat idempotency + queue dedupe)
- [x] Automatic clip queue on successful saves
- [x] Empty/inactive chat supported (manual/audio/hotkey still work; weak chat ignored)
- [x] StreamReady-aligned readiness findings integrated into Capture (no second app; Streamready inspected via GitHub, not cloned)
- [x] Targeted Vitest coverage for new modules + existing capture suite
- [ ] Actual application acceptance: playable clips from authorized OBS sessions across supported event signals — **BLOCKED** on this PC: OBS not running; `%APPDATA%\obs-studio\plugin_config\obs-websocket\config.json` has `server_enabled: false`
- [ ] Phase 1 accepted — **do not check** while blocked

## Phase 11 — StreamersTip ecosystem integration

- [x] Account seam only
- [ ] Planner destination
- [ ] Shared identity contract

## Phase 12 — Installation and first-run

- [x] Unsigned CI builds exist — not a creator installer
- [ ] Signed creator installer
- [ ] First-run flow

## Phase 13 — Product acceptance, competitive validation and beta

- [ ] Competitive validation
- [ ] Beta
- [ ] Release GO — currently **NO-GO**

## Tippy VOD feature parity

- [x] Canonical scanner result classifications, explanations, source previews and Director export actions share the Tauri media catalog.
- [x] Dedicated AI Highlights workspace uses the existing desktop cards and accepts existing Quick Cut, Social Cut and Full Moment versions when the scanner supplies them.
- [x] Source-linked OCR and speech evidence timeline. Windows verified cached OCR text and seeking to its timestamp.
- [ ] Extend the timeline to other scanner evidence types and verify with creator footage.
- [x] Expand Start, Expand End and manual boundary edits save against the canonical highlight and are available to Director and the editor. Windows validated precise saved boundaries.
- [x] Creator feedback persists in the canonical local moments.jsonl log and reloads on the highlight card.
- [ ] Unified Processing Jobs view exposes scanner stage progress, cancel, interruption recovery and Resume Last Recording. Capture already has scanner progress and cancellation.
- [x] Open a source-backed highlight in the editor without restarting analysis, edit captions, export via Director and keep the encounter association. Windows synthetic flow verified.
- [x] Native Explorer drop, both themes, and light theme persistence verified in Windows with synthetic media.
- [ ] Operator acceptance with real gameplay.
- [ ] Professionally composed webcam, gameplay and captions in vertical exports. See Phase 06A.
- [ ] One standalone installation and migration validation before legacy deprecation. See Phase 12.

## Adaptive workspace acceptance

- [x] Windows verified native-dimension preview, Fit/Fill, fullscreen, pixel-sized media, format-aware galleries, timeline zoom, real layer controls and preference persistence.
- [x] Square gallery playback and generated poster on Windows. Native 1366×768 window validated on the physical 2560×1440 display at 96 DPI.
- [ ] Additional physical DPI and monitor coverage, collapsible shell navigation, dedicated recordings gallery and advanced timeline controls.

## P0 Windows playback

- [x] Reproduced and repaired audio-only WebView2 playback on legacy proxy and cross-drive MKV routes. Five local codec fixtures, cache restart, Recordings, editor, library orientations, cached AI Highlight, composition and restored export checked.
- [ ] Founder workflow on fresh authorized gameplay, long OBS seeking and full version coverage. Comparable external runs require separate authorization.

## Founder alpha handoff

- [x] Windows founder launcher and persistent local profile, scanner folder default, native media selection, and explicit local analysis consent.
- [ ] First fresh authorized gameplay run, including Quick/Social/Full and creator review, followed by long OBS playback measurements.
- [ ] Standalone provisioning and authorized competitor runs.

## Canonical recording analysis

- [x] Configured imports hand off to the canonical scanner after explicit consent. Fixed Windows speech discovery and accept usable partial scanner manifests.
- [ ] Validate recommendation quality on diverse fresh recordings and long-session throughput. Full category-aware editorial and composition acceptance remains open.

## Cached positive highlight acceptance

- [x] Windows reused a compatible canonical cache, indexed its encounters and displayed a Top Highlight. A separate needs-review encounter played its Quick, Social and Full versions.
- [x] Windows edited a recommendation boundary, opened the source-backed project and exported, indexed and played a vertical clip with archived captions.
- [ ] Remove duplicate webcam imagery from Balanced composite framing and validate automatic framing on authorized footage.
- [ ] Validate fresh positive discovery and editorial quality across categories. Measure time to first highlight, CPU/GPU utilization and storage for a fresh long-recording run.

## Windows composition and editorial confidence

- [x] Rebuild and relaunch the founder Windows executable. Verify scanner reason and editorial explanation in the rebuilt interface with an isolated cached profile.
- [x] Preserve the full source when a selected embedded webcam cannot be separated from gameplay. Verify Balanced fallback on the cached recording and generated engineering cases for a safe crop, Floating, camera-free and independent camera.
- [x] Retain a death notice with a nearby frustrated reaction for editorial review without automatic promotion.
- [ ] Validate automatic embedded-camera discovery, gameplay framing and editor preview parity across presets on authorized footage.
- [ ] Validate fresh discovery with independent review across categories and collect cold/warm performance and resource measurements.

## Editorial policy and readiness

- [x] Standalone scanner typecheck after clean offline install with locked Node typings.
- [x] Historical recommendations are identified in the Windows library. Compatible cached uncertainty can be reassessed while preserving the original manifest.
- [x] Windows Balanced and Floating preview/export parity verified by decoded A/V hash for a cached composite project.
- [x] Founder launcher exposes existing offline runtime health checks without creating a new profile.
- [ ] Fresh creator evaluation across content categories. Blocked on authorized previously unseen footage and independent review.
- [ ] Automatic camera and framing acceptance across real layouts, standalone dependency and model provisioning, and approval workflow acceptance.

## Local approval and instrumentation

- [x] Windows local approval workflow with source-backed versions, swipe and keyboard alternatives, undo, persistence, canonical library filtering and selected-version editing.
- [x] Editor can suggest a stable corner inset for creator confirmation on generated engineering fixtures.
- [x] Scanner records persisted-recommendation latency, scanner-process CPU/peak RSS, output bytes, and archive/checkpoint/completed-job reuse.
- [ ] Validate touch swipe on physical hardware, account synchronization, automatic creator-camera identification and composition across categories.
- [ ] Bundle local runtimes/models and validate a standalone Windows installer in a clean environment.
- [ ] Measure fresh performance and quality with authorized media. Include child-process resource use, GPU utilization, and model initialization.

## Offline installer and integration preparation

- [x] Adjacent Windows runtime discovery and local installer staging with verified missing-payload guard.
- [x] Canonical scanner starts from an exported source tree outside its checkout.
- [x] Host GPU telemetry and OCR startup measurement exercised on generated engineering footage. Director duration reported on a blurred-preset fallback render.
- [x] Account-scoped, revisioned approval mutation contract prepared locally. External execution remains disabled.
- [ ] Build an installer from a complete redistributable offline payload and local NSIS tools. Validate storage selection, first-run recovery, offline processing and app restart on a clean Windows installation.
- [ ] Complete creator identification, borderless and semantic framing, and Windows child-process resource accounting.
- [ ] Fresh multi-category quality evaluation and competitive testing on authorized footage.

## Portable runtime verification

- [x] Stage the existing runtimes and models, verify development-environment independence on Windows, process and export a generated fixture, and reopen after restart.
- [ ] Provision the large offline payload from the consumer installation flow and verify clean install, storage selection, interruption recovery and uninstall.

## Completion program checklist (overlay)

Does not remap founder numbers. See `ROADMAP.md` mapping table.

- [x] Phase 0 — Integration audit: completed vs missing connections, duplicate paths, dependencies, canonical execution paths documented; no working components rebuilt
- [ ] Phase 1 — Lightweight live clipping (founder 10) — software implemented; real-OBS acceptance blocked
- [x] Phase 2 — Lightweight recording analysis (founder 08 nomination) — economical multimodal nominate + measured coverage/workload; desktop live mode wires `--lightweight`
- [x] Phase 3 — Advanced local intelligence (founder 08/09) — nominate→local intel; titles/versions/evidence; Director mp4s; zero-rec silent; GUI session partial
- [ ] Phase 4 — Claude integration mocked then authorized (founder 11)
- [ ] Phase 5 — Unified intelligence routing (founder 08)
- [ ] Phase 6 — Intelligent Director completion (founder 06/06A)
- [ ] Phase 7 — Creator experience end-to-end (founder 07 + Approvals + 11 seam)
- [ ] Phase 8 — Multi-category acceptance (founder 09/13)
- [ ] Phase 9 — Competitive validation (founder 13)
- [ ] Phase 10 — Final packaging / clean install (founder 12)

## 2026-12-14 Windows PR #39

- [x] Prime canonical startup with bounded native telemetry before Guard admission. Source tests passed.
- [ ] Validate a separately identified patched Windows candidate and bounded playback before any long-form session.

## Windows PG2 2026-12-14

- [x] Record native PG2 playback measurements and preserve 30-minute checkpoints.
- [ ] Validate corrected engine and recover failed evidence with explicit authorization before long-form acceptance.

## Phase 2.1 isolated candidate
- [x] Coalesce canonical running progress, instrument Rust allocations behind allocation-probe, and exercise offline TW60 library pagination.
- [ ] Validate full native build, memory stabilization, output equivalence and speed under separate authorization.

[ ] Validate combined Guard state, matched post-warm-up growth and independent clip quality under fresh authorization.

- Phase 2.5 pending independent gameplay labels, five genuine composition cases, synchronized GPU samples and worker acknowledgments before longer safety validation. Both Phase 2.4 benchmark grants spent.

- Phase 2.6 pending bounded approval for six review exports. Keep inference separate.

- Pending approval for three portrait layouts of the commentary interval only. Verify preview, source camera mask, gameplay and captions against native outputs.
