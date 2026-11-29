# Agent instructions

This repository is **Tippy Desktop** (Tippy AI Producer). It is a local Tauri 2 + React + Rust app. It does not change the StreamersTip website or the Flutter app.

## Role

You implement the next scoped slice on the active integration branch. Read the repo first. Reuse what exists. Do not rebuild the editor, OBS capture, scout, shorts, or FFmpeg engine unless the task names that subsystem.

## Inspect first

Before editing, read:

- `ROADMAP.md` — phase status
- `TASKS.md` — checkboxes with evidence
- `PROGRESS.md` — current truth
- `ARCHITECTURE.md` — ownership and storage
- `KNOWN_ISSUES.md` — blockers
- Existing code for the slice. Do not invent a parallel stack.

## Hard rules

- No placeholders that pretend to be features. Empty destinations must say they are empty.
- No fabricated progress. Check a task only when this repo contains evidence.
- Do not copy, move, delete, upload, or rewrite original recordings except where a task explicitly allows generated-file deletion.
- No paid APIs. No cloud models. No Mux, Firebase, Deepgram, or network inference from this app.
- Do not checkout, merge, or push `main`. Do not open a pull request unless the operator asks.
- Do not deploy, publish, upload media, or touch original recordings on disk.
- Stay credit-efficient: one slice, existing CSS, existing commands, no speculative refactors.

## Definition of done

A slice is done when:

1. The behavior exists in this repo, not only in docs.
2. `npm run typecheck` and `npm test` pass.
3. Rust tests were run with a toolchain that can build this crate, or the blocker is recorded in `KNOWN_ISSUES.md` and `PROGRESS.md`.
4. `TASKS.md` and `PROGRESS.md` match the code.
5. The phase is **not** marked `accepted` unless the operator says so after runtime validation.

## Commands

```bash
npm install
npm run check
npm run tauri dev
```

`npm run check` is `typecheck` + Vitest + `cargo test --manifest-path src-tauri/Cargo.toml`. Cargo needs Rust 1.91 (see `KNOWN_ISSUES.md`). If `rustc -V` is older, run `RUSTUP_TOOLCHAIN=1.91.0 npm run check`. Optional: `TIPPY_DATA_DIR` for project and library JSON.

Optional VOD sidecar checkout: set **`TIPPY_STREAMERSTIP_REACT_ROOT`** to the `streamerstipReact` clone (example Windows: `D:\streamerstipReact`). Same value can live in `flags.json` as `streamerstipReactRoot`. Requires `desktopVodIntelligence` true for spawn.

## Start here

`ROADMAP.md`, `TASKS.md`, `PROGRESS.md`. Product intent is `PRODUCT_SPEC.md`. Decisions are `DECISIONS.md`. Validation is `ACCEPTANCE_TESTS.md`.
