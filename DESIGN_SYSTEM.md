# Design system

Do not invent a new visual language. Follow the StreamersTip shell already in `src/styles.css`.

## Brand (founder)

| Token | Value | Use |
| --- | --- | --- |
| Background | `#0B0E14` | App canvas (`--obsidian`) |
| Purple | `#9248D2` | StreamersTip / Tippy brand |
| Blue | `#4897D2` | Secondary brand |
| Type | Nunito | Wordmark, product name, display |

Light and dark themes are later. This build is dark only (`color-scheme: dark`).

## What the comfort-glass shell actually uses

The current CSS is the source of truth for pixels:

- Background `#0B0E14`
- Glass fill `rgba(18, 16, 22, 0.38)` with blur 28px
- Cyan `#00F2FE` for creator actions (`.primary`, progress, active nav)
- Purple in the atmosphere gradient is `#7B2CBF` (legacy token, close to brand purple)
- Nunito for `.wordmark` and some display type
- Inter for dense UI (`@fontsource/inter`)
- Green success, red errors only
- Radius 12 / 18 / 24 / 28

Phase 02+ may move cyan/purple toward `#4897D2` / `#9248D2`. Do not add a third palette, new fonts, or rainbow worker colors to do that.

## Layout

Top bar: StreamersTip wordmark, Tippy Desktop, search, account. Left nav. Main workspace. Job bar. Panels use `.panel` / `.home-widget` glass. Library uses the same `.panel` cards and `.ghost` / `.primary` buttons.

## Copy

Calm, factual. No hype. Empty states say what is missing. Errors stay in `.banner`.
