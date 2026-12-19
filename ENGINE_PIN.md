# Canonical engine pin (acceptance stacks)

| Field | Value |
| --- | --- |
| Repo | `TristanDMartin/streamerstipReact` |

## Unified development candidate (this branch)

Phase 4 consolidation: desktop PR 31 (`88cbbe6` clipping + captions), PR 32 (`862bd3e` long-form playback), PR 33 (Find AI long-form wiring) + engine PR 112 (long-form on 111) + PR 113 (single-pass SigLIP/OCR) + DF-86 admission/pipeline fix.

**Next long-form candidate desktop:** `cursor/unified-longform-candidate-cc9c` (processing UX from PR 38 / `486be74` + gated customer Guard auto-admit). Frozen founder exe `5E656414…` stays frozen. Engine editorial (PR 126 / `cursor/editorial-webcam-next-cc9c`) progresses independently — pin bump to that tip only after GO.

| Field | Value |
| --- | --- |
| Branch | `cursor/phase32-engine-pipeline-b685` (PR 131; parent pin `fc63404b` / `cursor/longform-resume-provider-keyorder-cc9c`) |
| **Commit SHA** | `0292bab5f7ae8ae8598ca1216543e140832d04a1` |
| Recovery engine | Phase 3.3 webcam outer-boundary snap on draft PR 131. Previous overlay pin `5e9fb55e798d96e21e47ab55cc14406a49ffada2`. Previous persist pin `05baf90efb6aa4d920aa5d088ad878c7667cfa3a`. Previous freeze-tests pin `53a626b4ba3461ef44570cec03492e1551424835`. Frozen production boundary remains `8be1613db33c778090a5d34bd1a2316086b4a676`. Previous recovery pin `23e1295f4a4ca3995d663518894213602c0ca1c1`. Earlier recovery pin `fc63404b02ef572bdd672b74f0adc5ea71c2006d`. |
| Parent ancestry | PR 131 on PR 130 pin parent `c9859d72` ← PR 129 skip/recovery pin `fc63404b` (`cursor/longform-resume-provider-keyorder-cc9c`) ← PR 125 pin `9d308344` (`cursor/longform-speech-evidence-pin-cc9c`) ← PR 125 visual-led gate tip `1589eb77` ← editorial `db2a4e62` ← mirror tip `352a423f` ← ASS-stage `9e376fe8` ← boundary `ae7a5172` ← PR 122 visual-parity `3bb5a0eb` ← stage-resume `c649be83` ← DF-86e complete `a42249d6862ede906d98774557c40380ccdc4447` ← DF-86d `29cffe26031e799177f1e2a06101c0e74e5c1423` (`cursor/engine-df86d-cancel-resume-a428`) ← DF-86c `84cb09b5bd0e27b5f0ff7cc6e0a4f8c4f451fd3e` ← unified merge `af50ef84047fe8920fa5968ee1539abed86f71c2` (PR 112 `d19f4ca5` + PR 113 `c8128e51`) on PR 111 `5edfed96807c4230176f1137a7f286d5fef3020b` / PR 110 `9d0b6b6180882fc799edd2215e4610f3d6e129ca`. Generate **refuses** those older SHAs as stale on this branch. |
| Includes | Visual-led editorial publish gate (speech optional; incomplete dialogue does not veto distinctive visuals) + Nested r-* output mirror + libass ASS short-path staging for Accel userData trees (Windows path length) + DF-86e boundary (event bounds, Whisper words on candidates, cleanExit fan-out) + accel offline B/C/D + visual parity: checkpoint-trusted window skip; Qwen merge; stage-resume ranking→library→finalize→generate_ready; longform shield+rope silent-visual parity with short fixture (no threshold weaken). Prior DF-86e: per-window Qwen `temporal/lf-wN/` ledgers; duration-normalized cache keys; nested cancel markers; admission contract; `providerBatch.ts`. Dynamic captions `ef6d8bc4f970607a4199ce1ce838d3a0abfe24c1`, chrome `5e2bb462573a7ce6adbca2c7fbcb39cbf0158e6f`, goldens `89d3db5ccbc986d9c5d8fce96c3979652ccb7b5d`, consume `4500291c8ac61ecdf39273419f87c19f348775ce`, captions `ffc04213a24c96c4f35b73e5896e3ae2950f25da`, webcam `7fd167f391c22340c2c723fb88ce8a5eb07f9694`, T3 artifact `feed6490994824ceeb92cee56e46ae5cffc30abe`. Webcam overlay fuse helper unused by Find AI until PR 120 GO. |

**Do not pin only `5e9fb55e`, `05baf90e`, `53a626b4`, `fc63404b`, `9d308344`, `9e376fe8`, `ae7a5172`, `29cffe26`, `84cb09b5`, `e9f47de1`, `ecc4ed10`, `af50ef84`, `5edfed96`, `9d0b6b61`, `d170b1d0`, `d19f4ca5`, `c8128e51`, `3328e2e1`, `ef6d8bc4`, `89d3db5c`, `ffc04213`, or `4500291c`.** Runtime expected SHA is the Phase 3.3 webcam outer-boundary snap commit above (`0292bab5…`). Includes visual-led publish gate (speech optional). Frozen stage-resume exe `9F73F001…` / pin `E:\streamerstipReact-df86e-stage-pin` @ `3bb5a0eb` stays untouched. Frozen accel acceptance remains on `a42249d6` / exe `CCF41402…` — do not overwrite that freeze.

**Pin worktree:** keep a **detached** checkout at this SHA (e.g. `E:\streamerstipReact-df86e-pin` via `scripts/windows/ensure-engine-pin-worktree.ps1`). Do not point runners at an attached branch worktree — set `TIPPY_STREAMERSTIP_REACT_ROOT` to the detached pin path.

**Do not merge** PR 104, PR 107, PR 110, PR 111, PR 112, or PR 113 into `main`. Pin checkout only.

Generate **refuses** when the loaded engine SHA (after junction canonicalize) is not this pin.

`engine-version.json` is the authoritative expected engine commit. `ENGINE_PIN.md` and the Rust fallback must match that manifest. `scripts/windows/build-preview-idle.ps1` runs `scripts/windows/check-engine-pin-compat.mjs` **before compile** and again against the packaged runtime after the preview is staged. Startup validates the loaded engine against the embedded pin. Generate stays refused on mismatch. The loaded engine must be `0292bab5`. Previous overlay pin `5e9fb55e` is a mismatch. Previous persist pin `05baf90e` is a mismatch. Previous freeze-tests pin `53a626b4` is a mismatch. Frozen production boundary `8be1613d` is not the desktop pin.

## R3 Find AI persist only (minimum engine)

| Field | Value |
| --- | --- |
| Branch | `cursor/r3-findai-persist-split-5aad` (PR [#104](https://github.com/TristanDMartin/streamerstipReact/pull/104)) |
| **Commit SHA** | `b74078482bc060e1b216fea581dcc05ded9b056e` |
| Incident baseline | `8ed05a12d64781f146fe07b39170d21fc5a8f65d` — R3 Live `sidecar_exit:1` (PR [#96](https://github.com/TristanDMartin/streamerstipReact/pull/96)) |

Paired desktop minimum: PR [#25](https://github.com/TristanDMartin/streamerstip-desktop/pull/25) @ `874b2ad`.

## Local checkout

Use a detached pin at `0292bab5…`. Keep the previous overlay pin `5e9fb55e…` as history. Keep the previous persist pin `05baf90e…` as history. Keep the previous freeze-tests pin `53a626b4…` as the prior freeze. Keep the previous recovery pin `23e1295f…` as the earlier recovery freeze. Keep `E:\streamerstipReact-longform-resume-pin-fc63404b` at `fc63404b…` as the earlier recovery freeze. Keep `E:\streamerstipReact-longform-speech-evidence-20261214` at `9d308344…` for the preserved B2E7FBCE freeze. Do not overwrite `E:\streamerstipReact-df86e-stage-pin` @ `3bb5a0eb`. Frozen `E:\streamerstipReact-df86e-pin` stays `a42249d6` / exe `CCF41402…` — do not overwrite. `E:\streamerstipReact-unified-pin` may track the PR branch for development — runners must not use a drifted attached HEAD. Do **not** let Preview `tippy-runtime/engine` (junction `E:\tippy-vod-guard`) override it.

`scripts/windows/verify-preview-identity.ps1` reads the **first** 40-char SHA in the table above (`0292bab5…`).

`scripts/windows/provision-canonical-runtime.ps1` still defaults to incident `8ed05a12` unless `-ExpectedEngineSha` is passed — pass `0292bab5f7ae8ae8598ca1216543e140832d04a1` when staging this unified candidate.

## Remaining local-file dependencies (documented packaging gap)

- `E:\tippy-vod-tools` speech/ocr/vision venvs (junctions)
- Host HF hub cache under `%USERPROFILE%\.cache\huggingface\hub`
- Host `ffmpeg` / `node` when not already under `tippy-runtime\bin`
- Optional YuNet face weights (`services/tippy-vod-scanner/face/yunet.onnx` or `TIPPY_YUNET_MODEL`)
- Not a customer package; developer tippy-runtime junctions only
