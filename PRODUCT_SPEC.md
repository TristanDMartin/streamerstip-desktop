# Product spec — Tippy AI Producer

Local desktop app for a streamer to keep media on this PC, find moments, draft vertical Shorts, and edit them. StreamersTip web (planner, academy, analytics, Tippy chat) and the Flutter app stay separate. This spec is the founder producer plan reconciled against this repo. It is not a claim of CapCut, Descript, or Opus Clip parity.

## Product objective (completion program)

Complete Tippy Studio powered by StreamersTip as one unified intelligent content production application. Automatically discover worthwhile moments, understand context, create professional videos, and present them for creator approval. Preserve existing functionality and the approved design. Do not restart development or replace the master roadmap in `ROADMAP.md`.

Three complementary workflows:

1. Lightweight live clipping (chatbot, audio/visual signals, manual markers, OBS replay).
2. Local recording analysis (lightweight discovery + advanced local intelligence via the shared scanner).
3. Optional Claude-enhanced reasoning through the existing StreamersTip AI backend (mocked first; live spend separately authorized).

## In this repo today

Working prototype infrastructure, not accepted producer phases:

- Projects with atomic JSON, jobs, import, FFmpeg proxy/export (`mpeg4` / `aac`)
- Local scene/silence/transcript/Moment Scout/Shorts draft (center 9:16 crop, captions, Bold theme) — legacy parallel path
- Thin timeline editor (two video, two audio, captions, crop, punch-in, cut/crossfade, overlay, volume)
- Tippy team cards, Review Changes on a Short, packaging title/hook, QA checks
- OBS replay capture in-process (mock-tested; real OBS consumer acceptance still open)
- Comfort-glass Home shell; AI Highlights and local Approvals views
- Persistent media library catalog + Library view (Phase 01, in progress)
- Sidecar bridge to shared tippy-vod scanner/Director when `desktopVodIntelligence` is enabled

Placeholders: Review, Planner, Analytics, Brand Kit.

## Product requirements

### Local-first

Media stays on this machine. Privacy mode Local First refuses cloud model routes. Publishing always needs an explicit later approval. Original recordings are never deleted by library folder operations.

### Library

A catalog of folders and items. Folders are memberships, not copies. Trash is recoverable. Permanent delete is only for generated/export files, after a shared-reference check, and only with confirmation. Missing files can be relinked.

### Capture

OBS on this PC only (`127.0.0.1`). Replay buffer save. No Twitch clip download. Chat replay and VOD intelligence stay flag-off by default. See `docs/INTEGRATION.md`.

### Edit and Shorts

A real editor is still founder Phase 04 (Professional timeline editor). The thin timeline is not that phase. Phase 05 (Professional editing tools) is captions / layout / audio inspector — incomplete. Phase 06 is Intelligent Director and export: the canonical Director lives in streamerstipReact (`desktopDirector.ts` / `desktopAssembly.ts` + tippy-media). Desktop spawns those workers; it does not embed a second renderer. Rust Shorts remain a legacy center-crop path. Face-aware reframing stays refused while Local First and `desktopAutoReframe` is false.

### AI

Canonical recording intelligence is the shared tippy-vod scanner (speech, OCR, vision providers, editorial assessment). Local Moment Scout and optional Whisper.cpp remain prototype infrastructure in this repo. SigLIP, Qwen, and OCR models are **not** shipped inside the desktop crate; they are consumed via the scanner checkout or packaged engine. Do not call paid APIs without separate authorization.

### Identity and publishing

One local owner id in `account.json`. Label: waiting for the shared StreamersTip identity contract. No desktop OAuth. Mux/Firebase plans exist as refused stubs.

## Founder phases

Exact numbers are in `ROADMAP.md`. Do not remap them (Director is 06, OBS is 10, processing/OCR is 08). Phase 00 is documentation. Phase 01 is professional media management (this library). 06A sits immediately after 06.

## Phase 06A — Professional vertical composition and intelligent auto-reframing

Immediately after founder Phase 06 (Intelligent Director and export). In progress for manual layouts and safe fallback; automatic webcam discovery acceptance remains open.

Required, when that phase is in scope:

- Subject-aware 9:16 framing, not only a center crop
- Safe zones for captions, platform UI, and Brand Kit overlays
- Punch-in / letterbox / blur-fill as explicit choices, not silent defaults
- No face tracker that requires a cloud API
- `desktopAutoReframe` stays false until the local path is real
- Visual matrix in `ACCEPTANCE_TESTS.md` must pass before the phase can be accepted

This is not competitive parity with any named editor.

## Out of product for this repo

Website planner/analytics, Flutter, StreamersTip Cloud writes, signed installers, Premiere replacement.


## Adaptive media and editor requirements

Maintain aspect-ratio-aware source and composition previews with Fit, Fill, Actual size, fullscreen and adjustable height. Present format-specific media galleries, with mixed folders adapting to each item. Keep editorial details alongside highlight previews.

Separate playback, timeline and layer settings. Use real media thumbnails and available waveform data. Present independent camera and audio only when attached. Timeline resizing, scrolling and zoom must keep controls reachable. Preserve editing and workspace preferences after restart. Use the canonical Director for composition previews and exports.
