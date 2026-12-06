# Design system

Do not invent a new visual language. Follow the approved Tippy Studio brand tokens in `src/styles.css`. Comfort Glass floating chrome is **not** the target shell.

## Brand (founder / approved)

| Token | Value | Use |
| --- | --- | --- |
| Background | `#0B0E14` | Dark app canvas (`--obsidian`) |
| Purple | `#9248D2` | StreamersTip / Tippy brand |
| Blue | `#4897D2` | Secondary brand |
| Type | Nunito | Everywhere (UI + display) |
| Logo | Official StreamersTip mark | Header + window/app icon |

Light theme uses restrained light surfaces with the same purple/blue accents.

## Shell

- Compact header (≈48px), flush edges, no large floating rounded bar
- Compact sidebar: tighter padding, 8–10px radii, solid purple active fill (no purple→teal gradient)
- Restrained dark/light surfaces; minimal glass/blur and background glow
- Project title in header only when a project route is active (not on Home)
- Home is a creator dashboard: Projects, Approvals, StreamReady, AI Highlights
- Factual copy only — no promotional slogans

## Layout

Top bar: StreamersTip mark + Tippy Studio. Left nav. Main workspace. Activity Center at sidebar bottom. Panels use solid `--surface-raised` cards.

## Nav

`src/lib/nav.ts` — Home, Projects, StreamReady, Media Library, AI Highlights, Planner, Approvals, Ask Tippy, Settings.

## Tippy Guard

Resource protection, emergency stop, safe startup, and process cleanup must stay intact. `TIPPY_GUARD_SIMULATE` is test-only (Preview idle scripts); normal creator builds leave it unset so simulate UI/commands stay disabled.

## Copy

Calm, factual. No hype. Empty states say what is missing. Errors stay in `.banner`.
