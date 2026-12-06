# Tippy Studio acceptance matrix (single source)

**Updated:** 2026-12-05 ~9:25 PM America/New_York  
**Owner:** Cursor (sole Tippy Studio development owner)  
**Release:** CRITICAL NO-GO  
**Crash cause:** UNCONFIRMED  
**Build:** desktop PR #18 `cursor/tippy-guard-integ-cb23` · `E:\streamerstip-desktop-guard-integ`  
**Scanner:** PR #96 · `E:\tippy-vod-guard`  
**Founder app:** untouched  
**Scope stop:** Home + New Project only — do not apply visual treatment to other pages until founder review.

## Three acceptance axes (required)

| Axis | Home | New Project | Other pages | Notes |
| --- | --- | --- | --- | --- |
| **Visual quality** | **Failed** | **Failed** | Not started | Founder rejected prior Preview look; correction shipped for review — not accepted until founder says so |
| **Responsive quality** | **Unverified** | **Unverified** | Unverified | Evidence captured (resize + collapsed sidebar); awaits founder review |
| **Functional / system stability** | **Partial** | **Partial** | Partial | T1 idle stability accepted earlier; Tippy Guard protections preserved; T2 unauthorized |

## Controlled test ladder

| Gate | Scope | Auth | Status |
| --- | --- | --- | --- |
| T1 stability | Idle Preview (no import/models/render) | Authorized | **Accepted** |
| T1 visual correction | Home + New Project only | Authorized | **Ready for founder visual review** — Visual still Failed until approved |
| T2 | 30 s recording | Needs separate auth | UNAUTHORIZED |
| T3–T8 | Hold | Not authorized | Hold |

## Preview / shortcut

- Exe: `E:\streamerstip-desktop-guard-integ\src-tauri\target\preview\tippy-studio-preview.exe`
- Shortcut: Desktop `Tippy Studio Preview Idle.lnk`
- Screenshots: store `media/t1-idle/70`–`78` (Home/NP dark+light, resize, collapsed sidebar)
- Capture: `scripts/windows/t1-home-newproject-capture.ps1`

## CI

PASS — Desktop check success @ `889c949` (PR #18 run https://github.com/TristanDMartin/streamerstip-desktop/actions/runs/47597857262)

## Restrictions

No Claude spend · no T2 · founder app untouched · CRITICAL NO-GO · stop after Home/New Project for founder review.
