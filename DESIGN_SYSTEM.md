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

## Nav mapping (prototype → founder)

`src/lib/nav.ts` is the shared map. The shell still routes to the same Tauri views: **Overview** is the Home route (`data-testid="nav-home"`). **All Videos**, **My Folders**, **Favorites**, and **Trash** open **Library** with different filters (not new stores). **AI Highlights**, **Video Editor**, **Processing Jobs**, and **Recordings** use honest empty destinations until their phases land. Home, Projects, and Capture stay available.

## Copy

Calm, factual. No hype. Empty states say what is missing. Errors stay in `.banner`.


## Adaptive media workspace

Keep the existing StreamersTip shell, theme tokens and typography. Size video to source metadata and workspace bounds. Default to Fit, make intentional Fill and native-size scrolling explicit, and reserve dedicated space for playback controls. Distinguish source, edited composition and exported playback. Keep safe-zone guides out of the rendered media.

Use 16:9 landscape, 9:16 portrait and 1:1 square library previews. Keep card controls outside the video frame and use actual media posters. Group related settings in contextual inspector sections. Label tracks from actual project data and expose only supported layer actions. Persist panel sizes and preferences locally.
