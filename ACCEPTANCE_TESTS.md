# Acceptance tests

Distinguish **unit** (CI / `npm test` / `cargo test`) from **runtime** (human on a machine with media, OBS, or FFmpeg). Caption sync ≤ 200ms is a **target**, not a measured result.

## Unit (required for Phase 00/01 slices)

| Area | Command | Pass means |
| --- | --- | --- |
| TypeScript | `npm run typecheck` | `tsc --noEmit` exits 0 |
| Frontend | `npm test` | Vitest, including library helpers + LibraryView smoke |
| Rust library | `cargo +1.91.0 test --manifest-path src-tauri/Cargo.toml` | `library.rs` tests listed below, plus existing crate tests |
| Contract fixtures | `node --experimental-strip-types contracts/runner/run-fixtures.ts` | 26 pass (existing) |

`library.rs` must prove: nested folders; membership without copying the file; folder delete does not delete the source; trash/restore; refuse permanent delete of an original; duplicate path upserts one item.

## Runtime (not claimed by CI)

| Check | How | Status in this environment |
| --- | --- | --- |
| Library round-trip | `npm run tauri dev`, import a video, open Library, folder, trash, restore | Not run in the agent unless noted in `PROGRESS.md` |
| Missing file + relink | Rename source, badge appears, relink | Runtime |
| Permanent delete original | Confirm dialog + backend refuse; file still there | Unit covers backend; UI confirm is runtime |
| Real OBS save | Streaming PC runbook in `docs/WINDOWS_BUILD_AND_DEVICE_TEST.md` | **BLOCKED** here |
| Whisper transcript | `whisper-cli` + ggml model | Optional; fail closed |
| Caption sync 200ms | Watch burned captions vs speech | **Target only** |

Existing OBS/media scripts: `docs/TEST_REPORT.md`.

## Windows — Phase 01 library

Script: `scripts/windows/phase-01-library-acceptance.ps1`

- Sets isolated `TIPPY_DATA_DIR`, runs `cargo test library --manifest-path src-tauri/Cargo.toml`
- Manual UI section: PASS / FAIL / BLOCKED lines for folders, DnD, multi-select, rename, playback, trash rules, relink, persistence, export indexing
- Launch: `npm run tauri dev` from the worktree
- VOD smoke: **BLOCKED** unless `desktopVodIntelligence` and `TIPPY_STREAMERSTIP_REACT_ROOT`; do not run `cli.ts preflight` on founder media from the script (placeholder only)

Integration matrix: `docs/INTEGRATION_COMPATIBILITY.md`.

## Phase 06A visual matrix (not started)

Founder Phase 06A sits immediately after Phase 06 (Intelligent Director and export). It is not a remapped Shorts phase. Run when auto-reframe exists. Record pass/fail per row. Do not mark 06A accepted without this.

| Fixture | Expect |
| --- | --- |
| Single talking head, 16:9 | Subject inside 9:16; head not cropped; caption safe zone clear |
| Two people | Chosen subject tracked or explicit split; no silent jump cuts |
| Gameplay + facecam | Facecam readable or gameplay chosen; document which |
| No face / wide shot | Center or letterbox/blur-fill; no hallucinated tracker |
| Rapid motion | Crop stays stable enough to watch; no cloud API |
| Caption-heavy | Captions remain inside safe zone after reframe |
| Brand overlay | Watermark/logo not covered by platform UI chrome |

Local First stays on. `desktopAutoReframe` stays false until these can be demonstrated with a local path.


## Adaptive media UI

Validate the running Windows app with authorized media at 1366×768, 1920×1080, 2560×1440, 3840×2160, ultrawide, smaller resized windows and supported display scaling. Verify both themes and persistence after restart. Use actual horizontal, portrait, square and ultrawide media. Check visible controls and undistorted Fit playback, deliberate cropping in Fill, native-size scrolling, fullscreen, safe guides and preview height. Inspect mixed and orientation-specific galleries. Exercise timeline height, zoom, scrolling, layer actions and collapsed settings with real project data. Capture representative screenshots and verify exported media separately.
