# Roadmap

Founder producer phases **00–13**, plus **06A** immediately after 06. Status: `not_started` | `in_progress` | `blocked` | `accepted`.

Phase **00 is accepted** (documentation). Phases **01–13** are not accepted (**0 of those 13**). Counting 00–13 as fourteen: **1 accepted** (00 only). 06A is extra and not accepted. No product phase is accepted.

Existing prototype work on `cursor/obs-replay-prototype-a23e` (old spec phases 0–6, comfort-glass, OBS capture) is **incomplete infrastructure**. It is credited under the matching producer phase. It does not accept that phase.

| Phase | Name | Status | Infra already in this repo |
| --- | --- | --- | --- |
| 00 | Documentation and agent recon | `accepted` | These files |
| 01 | Persistent media library | `in_progress` | `library.json`, `LibraryView` (this slice). Not accepted |
| 02 | Producer shell (Overview, AI Highlights, …) | `not_started` | Comfort-glass nav: Home / Projects / Capture. Do not rip those out here |
| 03 | Smart folders (dimension-driven) | `not_started` | Nested folders exist; no auto folders from width/height |
| 04 | Professional timeline editor | `not_started` | Thin editor on the project. **Not** Phase 04 complete |
| 05 | Transcripts and captions | `not_started` | Local whisper-cli optional; caption track on Shorts/editor. 200ms sync is a **target**, not a result |
| 06 | Shorts pipeline | `not_started` | Draft Shorts: trim, silence, center 9:16, Bold captions, export preset |
| 06A | Professional vertical composition and intelligent auto-reframing | `not_started` | Center crop only. `desktopAutoReframe` default false |
| 07 | AI Highlights / Moment Scout | `not_started` | Local scout shortlist. No SigLIP / Qwen / OCR in this repo |
| 08 | Director and multi-agent workspace | `not_started` | Tippy team cards, jobs, pause/resume/cancel. No Director model |
| 09 | OBS capture and VOD sidecar | `blocked` (real OBS) | In-process capture, mock tests. Real hardware not run. VOD flag off |
| 10 | Review, Planner, identity | `not_started` | Short Review Changes. Nav Review/Planner are placeholders. Account seam only |
| 11 | Packaging and publishing | `not_started` | Local title/hook, QA. Mux/publish refused |
| 12 | Analytics and Brand Kit | `not_started` | Nav placeholders. `brandProfile: {}` |
| 13 | Operator mode and production hardening | `not_started` | Flags off. Unsigned builds. Production NO-GO |

Next: finish Phase 01 (library polish: drag-drop between folders) then Phase 02 only when 01 is ready for operator review. Do not skip to editor or models.
