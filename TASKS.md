# Tasks

Check only with evidence in this repo. `[x]` = present. `[ ]` = not done.

## Phase 00 — Documentation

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

## Phase 01 — Persistent media library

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
- [ ] Drag-and-drop between folders (next slice)
- [ ] Runtime library pass in `tauri dev` with a real recording
- [ ] Phase 01 accepted — **do not check**

## Phase 02 — Producer shell

- [ ] Overview / AI Highlights IA
- [ ] Do not remove Home / Projects / Capture until this phase

## Phase 03 — Smart folders

- [ ] Dimension-driven smart folders

## Phase 04 — Professional editor

- [ ] Full editor (thin timeline in `EditorBoard` is **not** this)

## Phase 05 — Transcripts and captions

- [ ] Caption sync ≤ 200ms measured (target only today)
- [x] Optional local whisper path exists (`speech.rs`) — not Phase 05 complete

## Phase 06 — Shorts pipeline

- [ ] Phase 06 accepted
- [x] Draft Shorts + center crop exist — incomplete infra

## Phase 06A — Vertical composition / auto-reframe

- [ ] Subject-aware 9:16
- [ ] Visual matrix in `ACCEPTANCE_TESTS.md`

## Phase 07 — AI Highlights

- [ ] SigLIP / Qwen / OCR — **not in this repo**
- [x] Local Moment Scout shortlist — incomplete infra

## Phase 08 — Director / multi-agent

- [ ] Director
- [x] Team cards / jobs — incomplete infra

## Phase 09 — OBS + VOD

- [x] In-process OBS capture + mock tests
- [ ] Real OBS hardware test (**BLOCKED**)
- [ ] VOD sidecar on (`desktopVodIntelligence` default false)

## Phase 10 — Review / Planner / identity

- [ ] Review destination
- [ ] Planner destination
- [ ] Shared identity contract

## Phase 11 — Packaging / publishing

- [ ] Publish path (currently refused)

## Phase 12 — Analytics / Brand Kit

- [ ] Analytics destination
- [ ] Brand Kit destination

## Phase 13 — Operator / production

- [ ] Signed builds
- [ ] Operator mode
- [ ] Production GO
