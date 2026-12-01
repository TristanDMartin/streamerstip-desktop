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
- [ ] Full editor (thin timeline is **not** this)

## Phase 05 — Professional editing tools

- [ ] Captions / layout / audio inspector complete
- [ ] Caption sync ≤ 200ms measured (target only today)
- [x] Optional local whisper path exists (`speech.rs`) — not Phase 05 complete

## Phase 06 — Intelligent Director and export

- [x] Draft Shorts export exists — incomplete infra
- [ ] Director renderer in this repo
- [ ] Phase 06 accepted

## Phase 06A — Professional vertical composition and intelligent auto-reframing

- [ ] Subject-aware 9:16 (center crop only today)
- [ ] Visual matrix in `ACCEPTANCE_TESTS.md`

## Phase 07 — Detailed AI Highlights experience

- [x] Local Moment Scout shortlist — incomplete infra
- [ ] Evidence workspace

## Phase 08 — Processing engine and reliability

- [x] Existing job infrastructure.
- [x] Partial Phase 08 reliability accepted from the isolated scanner branch at `abe7b2ef`. A synthetic desktop fixture exercised interruption at frame extraction, resume, process-level duplicate rejection, completed reuse, library population, and theme persistence.
- [x] Primary Tauri VOD panel can request the existing local scanner job at the configured checkout, with a selected audio track. The bridge keeps stage progress and cancellation available while processing.
- [x] Completed scanner manifests update canonical encounter records, source previews, editorial versions and available posters in the primary catalog. Explicit Director exports use the existing worker and probe dimensions before indexing.
- [ ] Windows Tauri execution of the scanner-to-library and Director integration. Rust is installed; the MSVC linker and SDK installation is pending.
- [ ] Native Browse submission, Explorer drag-and-drop, and cancellation/recovery at each expensive stage.
- [ ] Phase 08 accepted.

## Phase 09 — Gameplay and editorial intelligence quality

- [ ] Independent annotations / held-out recordings (**BLOCKED** this session)

## Phase 10 — Live gameplay capture and OBS

- [x] In-process OBS capture + mock tests
- [ ] Real OBS hardware test (**BLOCKED**)
- [ ] VOD sidecar on (`desktopVodIntelligence` default false)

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
