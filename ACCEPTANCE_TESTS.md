# Acceptance tests

Distinguish **unit** (CI / `npm test` / `cargo test`) from **runtime** (human on a machine with media, OBS, or FFmpeg). Caption sync ≤ 200ms is a **target**, not a measured result.

## Completion Phase 0 — Integration audit (accepted 2026-12-03)

| Check | Evidence | Result |
| --- | --- | --- |
| Desktop HEAD | `E:\streamerstip-desktop-codex` on `codex/phase08-product-integration` | `4f2b04bb5d6294b750b34cd01154a0d5d64e7e09` |
| tippy-vod HEAD | `E:\tippy-vod-codex-integration` on `codex/tippy-vod-integration` | `5660f4d77d8213c377ea13bd37def88bb68f9c97` |
| Architecture verified | Canonical paths + dependency map in `ARCHITECTURE.md` | PASS |
| Phase dependency map | Completion 0–10 ↔ founder 00–13/06A in `ROADMAP.md` | PASS |
| No rebuild of working components | Inspect-only audit; docs integration only | PASS |
| Docs integrated | `ROADMAP.md`, `TASKS.md`, `PRODUCT_SPEC.md`, `ARCHITECTURE.md`, this file | PASS |

Phase 0 does not claim runtime media, OBS, Claude, or packaging acceptance.

## Completion Phase 1 — Lightweight live clipping

Acceptance requires actual playable clips captured from authorized OBS sessions using different supported event signals. Engineering tests alone do not accept the phase.

| Signal | Software expectation | Runtime status on this PC |
| --- | --- | --- |
| Manual Save moment | Saves replay; enqueues clip; dedupes | Unit/mock PASS; live OBS **BLOCKED** |
| Global hotkey | Same as manual when shortcut registered | Unit/mock PASS; live OBS **BLOCKED** |
| Chat keyword (`!clip`, configurable) | Adaptive accept when chat flag on | Unit/mock PASS; live OBS **BLOCKED** |
| Chat emote burst | Accepts when chat busy and emote density high | Unit/mock PASS; live OBS **BLOCKED** |
| Empty/inactive chat | Does not block manual/audio; ignores empty chat posts | Unit/mock PASS |
| Audio spike | Calibrated sustained threshold fires one save | Unit/mock PASS; live OBS **BLOCKED** |
| Latency compensation | Clip window shifted earlier by configured ms | Unit PASS |
| Dedup / auto queue | Window, file, chat key, and queue dedupe | Unit/mock PASS |
| StreamReady-aligned readiness | Capture shows PASS/WARN/FAIL/NOT_TESTED/UNSUPPORTED findings; Tippy never sends stream/record commands | Unit PASS; live OBS **BLOCKED** |

Blocker (exact): OBS Studio binary present at `C:\Program Files\obs-studio\bin\64bit\obs64.exe`, process not running; obs-websocket `server_enabled` is `false` in `%APPDATA%\obs-studio\plugin_config\obs-websocket\config.json`. StreamReady checkout missing at `E:\Streamready` (contracts inspected from `TristanDMartin/Streamready` on GitHub only). Do not mark Phase 1 accepted until live playable clips are verified.

## Completion Phase 2 — Lightweight recording analysis (accepted 2026-12-03)

Economical candidate nomination across speech, audio, scene, OCR, visual, and available audience signals. Adaptive windows preserve surrounding context. No expensive temporal/SigLIP/LLM reasoning.

| Characteristic | Input | Windows | Coverage | Wall | Modalities | Expensive reasoning |
| --- | --- | --- | --- | --- | --- | --- |
| Silent gameplay excerpt (75s) | `…/silent-development-excerpt.mp4` | 2 | 0.422 (31.6s/75s) | 2.9s | scene, visual | false |
| Synthetic positive fixture (60s) | `…/fixtures/positive-fixture.mp4` | 1 | 1.0 (60s/60s) | 2.0s | audio, visual | false |
| Short spoken clip (4.6s) raw | `…/spoken-test.mp4` | 0 | 0 | 0.7s | none | false |
| Short spoken + speech/OCR/audience | same + injected available signals | 1 | 1.0 | 0.6s | speech, ocr, audience | false |
| Unit multimodal suite | synthetic hits | ≥3 windows | >0 | n/a | all six | false |

Evidence artifacts: `E:\Tippy-Test-Media\jobs\phase2-lightweight\*\lightweight-nominate.json`. Desktop live processing plans `job … --lightweight true` against tippy-vod. work.mp4 was not special-cased.

## Completion Phase 3 — Advanced local intelligence (engineering closed 2026-12-03 after shared media contract; release still NO-GO)

Whisper CUDA (`small.en`, ctranslate2 cuda_devices=1) + OCR/vision from `E:\tippy-vod-tools`. Lightweight nominate feeds advanced local intelligence. Titles, why-worth-clipping, confidence, Quick/Social/Full versions, evidence, and Intelligent Director H+V mp4s produced for eligible rows. Director claims unique leaves **and** reuses compatible render identities so retries/restarts do not duplicate content.

### Permanent Phase 3 quality gates (8/8 — shared clip playback + media contract)

| # | Gate | Status |
| --- | --- | --- |
| 1 | Same-event merge | **PASS** — pipeline + AI Highlights/All Videos 2 moments |
| 2 | Distinct nearby preserve | **PASS** — black vs wait |
| 3 | Reanalyze / restart / retry | **PASS** — restart no growth; render identity units |
| 4 | Concurrent render | **PASS** — exclusive claim units |
| 5 | Clip duration accuracy | **PASS** — Highlights/Approvals/All Videos/folders/editor clip-relative |
| 6 | Source-backed preview mapping | **PASS** — shared `resolveClipPlayback`; no 0:45 on selected clips |
| 7 | ffprobe export check | **PASS** — 10.000s / 34.643s |
| 8 | Library grouping | **PASS** — `applyCanonicalMediaContract` everywhere; opt-in Trash consolidation |

Phase 3 **engineering closed**. Editorial quality remains open. Release **NO-GO**. Phase 4 mocked Claude proceeds with the same encounter + render identity contract.

| Path | Input | Wall | Result |
| --- | --- | --- | --- |
| Mixed reaction (studio e2e) | `smp-loud_reaction-1800-1800s.mp4` | **122.9s** | 38 Whisper words; prior run produced overlapping recommendations (P0.1); H+V Director mp4s with matching `*.trim.json` |
| Mixed reaction (earlier) | same | 108s | 3 recommended; 3 horizontal Director mp4s |
| Speech-leaning podcast | `smp-quiet_speech-1742s.mp4` | 56s | 15 words; **0 recommended** (incomplete speech stays needs-review) |
| Silent gameplay | `silent-development-excerpt.mp4` | 81s | 0 words; **0 recommended**; visual nominations held at needs-review |
| Unit | speech/visual/edu/gaming/empty + Director output dirs + dedupe/identity | n/a | localIntelligence + directorOutput + encounterDedupe |

Studio e2e playable outputs (`E:\Tippy-Test-Media\jobs\phase3-e2e-studio\…\rendered-clips\director\`):
- `…-local-reaction-2357\…\{horizontal,vertical}.mp4` (~34.64s)
- `…-local-reaction-1500\…\{horizontal,vertical}.mp4` (~10.00s)
- `…-local-reaction-6500\…\{horizontal,vertical}.mp4` (~10.00s)

Desktop native acceptance artifacts: `E:\Tippy-Test-Media\jobs\phase3-desktop-gui\`. Phase 3 shared-contract close: desktop `1063fa6`. Phase 4 mocked Claude: desktop `34018e5`, tippy-vod `796f7fc6`. Release **NO-GO**.

## Completion Phase 4 — Claude integration (mocked accepted 2026-12-04)

| Check | Result |
| --- | --- |
| Tippy Local / Tippy AI Enhanced controls | **PASS** in Capture VOD panel |
| Evidence-share consent for AI Enhanced | **PASS** (blocks without consent) |
| `--claude-mock` sidecar + scanner | **PASS** |
| Bounded evidence packages | **PASS** (no full-video upload) |
| Mock Claude merge + dedupe | **PASS** — 5→2 canonical moments; no duplicate blowup |
| Playback/duration regression | **PASS** — Highlights still 0:10 / 0:35 |
| Live Anthropic / API keys in desktop | **Blocked / not present** — mock only |
| Live Claude intelligence quality | **OPEN** — requires separate founder authorization |

Evidence: `E:\Tippy-Test-Media\jobs\phase3-desktop-gui\artifacts\phase4-mock-accept.json`.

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

## Playback and founder acceptance

Use the local Windows Tauri build with original recordings the creator has authorized. Begin with source playback and seek near the beginning, middle and end. Verify visible picture, audio tracks, timestamps, folder and recording playback, AI Highlights, editor, composition preview and exported playback. Confirm restart persistence and use an isolated generated asset for Trash and restore. Record exact codec, container, dimensions, frame rate, track count, drive and whether WebView2 used the original or the playback copy. Short engineering fixtures do not establish long-recording reliability or creator quality.

## Comparable creator evaluation

Reuse the existing scanner fresh-recording blind-review workflow. Keep the authorized source, version, independent label set and source timecodes fixed. Use a different reviewer or blinded review pass for candidate clips. Compare Eklipse and OpusClip on highlights and short-form output. Compare Medal on capture and library workflows, marking unavailable comparable tasks as such. Do not submit footage to an external service without separate authorization.

Use the same matching rule and sample count for precision, recall, false positives, duplicates and absolute boundary error. Record webcam placement, gameplay visibility, caption correctness and timing, elapsed time, CPU/GPU use where observable, export failures, corrective edits and would-post preference. Record product version and settings. Keep engineering results separate from creator judgments.

## Windows playback compatibility observed

| Fixture | WebView2 result |
| --- | --- |
| MP4, H.264, 1920?1080, 60 fps | Original picture and seek |
| MP4, H.264, 3840?2160, 30 fps | Original picture and seek |
| MOV, HEVC, 2560?1440, 30 fps | 960?540 H.264 playback copy, seek passed |
| MKV, AV1, 640?360, 30 fps, silent | Original picture and seek |
| MKV, MPEG-4 Part 2, 640?360, 30 fps, two AAC tracks, E: drive and punctuation in path | Validated H.264 copy, both audio tracks retained, seek and reuse after restart passed |

Windows playback repair requires a local FFmpeg build with Media Foundation H.264 encoding (h264_mf). The local debug build was launched with that dependency on its process PATH. These short synthetic results do not establish sustained playback or seeking on long recordings, hardware-decoder coverage, arbitrary OBS encodings, or playback of each editorial variant.

## Founder alpha run record

Record the authorized source identity and duration, application commit, scanner job ID, import and processing times, peak GPU and CPU readings (or unavailable), recommendation count, and artifacts. Record playback-copy size, time to first picture, seek latency and whether reopening reused the same copy. Track Quick, Social and Full separately. Enter independent reviewer notes for boundaries, framing, caption accuracy and sync, and posting preference.

| Measure | Tippy Studio | Eklipse | Medal | OpusClip |
| --- | --- | --- | --- | --- |
| Discovery and relevance | | | | |
| Clip boundaries | | | | |
| Webcam framing and gameplay visibility | | | | |
| Caption quality and timing | | | | |
| Editing effort and elapsed time | | | | |
| Export reliability and finished quality | | | | |
| Would post | | | | |

Leave untested or unavailable results empty. Use comparable source footage and settings, record measured evidence separately from scores, and keep intake and processing local until external authorization exists.

To launch the local Windows founder build, run `scripts/windows/build-founder.ps1` once, then `scripts/windows/launch-founder.ps1`. It uses a dedicated executable (`tippy-studio-founder.exe`) and persistent profile under `LocalAppData/Tippy Studio Founder`, with bundled frontend assets (no Vite) and without CDP automation ports. Automation must launch the separate development executable via `scripts/windows/launch-dev.ps1` against an isolated `TIPPY_DATA_DIR` under `Tippy-Test-Media`, and may only restart when `TIPPY_ALLOW_AUTOMATION_RESTART=1` (see `scripts/windows/safe-stop-dev.mjs`). Open a project or choose a recording in Capture, confirm local analysis, and start the scanner. Select an independently authorized fresh recording for the scored run.

### Local scored intake

Use previously unseen, authorized originals for seven separate groups. Cover gameplay with commentary, silent gameplay, horror, podcasts, Just Chatting, reactions and educational content. Keep cached and generated fixtures out of the scored set. Before opening Studio, the optional launcher argument `-CheckRecording <authorized-file>` reports local runtime, model-cache, GPU and available storage checks without analyzing the file or creating a profile.

Have an independent reviewer identify worthwhile moments and expected start/end times before seeing the generated recommendations. Freeze eligibility, the time-overlap matching rule and the sample size before scoring. Match at most one recommendation to each labeled moment. Report precision (matched recommendations divided by recommendations), recall (matched moments divided by labeled moments), duplicate rate, median absolute start/end errors, export success rate and blinded posting preference. Keep cases with zero expected highlights. Compare cold and warm runs with the same settings and log first-highlight time, model initialization, total time, CPU/GPU, peak memory and storage. The proposed targets are at least 90% precision and recall, under 2% duplicates, under one second median boundary error, at least 99% successful exports and at least 50% competitive blind preference. Leave measurements blank until completed.

### Offline Windows installer acceptance

The build workstation runs scripts/windows/build-offline-installer.ps1 with an explicit local OfflinePayload directory and a new OutputDir. StageOnly verifies the payload and stages the canonical engine without running the installer compiler. StageOnly requires the Node, FFmpeg and FFprobe binaries in bin, the three relocatable Python providers in python, and offline Hugging Face models in models/huggingface. An installer build also requires Fixed Version WebView2 in webview2, reviewed THIRD_PARTY_NOTICES.txt, and the local Tauri NSIS compiler and plugin. Installer creation does not provision missing payloads over the network.

In a clean Windows environment with network disconnected, run the installer, launch Studio without adding tools to PATH, select adequate storage, import authorized engineering media, process highlights and render an export. Restart and confirm the saved library. Use an isolated copy with one missing dependency to verify actionable setup recovery. Record installer hash, tool/model versions and all outcomes.

### Windows packaging inventory and remaining inputs

The Windows build workstation has MSVC, the Windows SDK, Node 26.13.1, FFmpeg/FFprobe 9.1, and CPython 3.12.10. Its speech, OCR and vision packages are installed in three distinct developer environments. Local caches include the faster-whisper small.en, SigLIP and pinned Qwen3-VL weights. Use separate relocatable provider directories under python/speech, python/ocr and python/vision to retain their compatible dependencies. The staged bin, Python and model trees total about 13.8 GB uncompressed. Stock NSIS has a 2 GB executable limit, so the full runtime needs a separate local provisioning payload within the installation flow. [NSIS size limit](https://nsis.sourceforge.io/I_get_an_error_when_compiling_large_installers)

| Missing input | Version and size | License and official source |
| --- | --- | --- |
| Tauri NSIS toolchain archive | NSIS 3.11, 2.25 MB | NSIS zlib/libpng with component exceptions. [Archive](https://github.com/tauri-apps/binary-releases/releases/expanded_assets/nsis-3.11) · [License](https://nsis.sourceforge.io/License) |
| Tauri NSIS plugin | 0.5.3, 33.5 KB | MIT or Apache-2.0. [Release](https://github.com/tauri-apps/nsis-tauri-utils/releases/expanded_assets/nsis_tauri_utils-v0.5.3) · [License sources](https://github.com/tauri-apps/nsis-tauri-utils) |
| Fixed Version x64 WebView2 | Select a supported version for the installer and record it at build time. Microsoft documents over 250 MB of installed binaries. The exact download size depends on the selected version. | Microsoft redistribution terms at download. [Official download](https://developer.microsoft.com/en-us/microsoft-edge/webview2/#download-section) · [Distribution guide](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution) |

The installed Evergreen runtime is available for a same-machine engineering smoke test. Redistribution notices for the final payload, large offline provisioning, and isolated install/uninstall remain separate acceptance requirements. No assets were downloaded.
