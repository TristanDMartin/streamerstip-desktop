# Canonical engine pin (acceptance stacks)

| Field | Value |
| --- | --- |
| Repo | `TristanDMartin/streamerstipReact` |

## Phase 2.1 offline candidate

| Field | Value |
| --- | --- |
| **Commit SHA** | `eddbd49cf57d026d4be4dc10c90b4252e9bccff5` |
| Scanner | `E:\tippy-phase2-engine-20261215` |
| Branch | `local/phase2-scanner-20261215` |

The following section is historical founder evidence. Leave the founder runtime unchanged.

## Unified development candidate (historical)

Phase 4 consolidation: desktop PR 31 (`88cbbe6` clipping + captions), PR 32 (`862bd3e` long-form playback), PR 33 (Find AI long-form wiring) + engine PR 112 (long-form on 111) + PR 113 (single-pass SigLIP/OCR) + DF-86 admission/pipeline fix.

**Next long-form candidate desktop:** `cursor/unified-longform-candidate-cc9c` (processing UX from PR 38 / `486be74` + gated customer Guard auto-admit). Frozen founder exe `5E656414…` stays frozen. Engine editorial (PR 126 / `cursor/editorial-webcam-next-cc9c`) progresses independently — pin bump to that tip only after GO.

| Field | Value |
| --- | --- |
| Branch | `cursor/engine-stage-resume-ingest-bounds-cc9c` (PR 125; on PR 122 tip `3bb5a0eb` / `cursor/longform-stage-resume-cc9c`; ancestry includes `cursor/engine-df86d-cancel-resume-a428`) |
| **Commit SHA** | `9d308344eac2d301031f69de5d7908e55861cfdd` |
| Recovery engine | `E:\streamerstipReact-longform-speech-evidence-20261214` with typed Whisper evidence and completed speech restoration. Previous PG2 pin `1589eb779a8c079d79959718febd9c8529019003`. |
| Parent ancestry | PR 125 visual-led gate tip `1589eb77` ← editorial `db2a4e62` ← mirror tip `352a423f` ← ASS-stage `9e376fe8` ← boundary `ae7a5172` ← PR 122 visual-parity `3bb5a0eb` ← stage-resume `c649be83` ← DF-86e complete `a42249d6862ede906d98774557c40380ccdc4447` ← DF-86d `29cffe26031e799177f1e2a06101c0e74e5c1423` ← DF-86c `84cb09b5bd0e27b5f0ff7cc6e0a4f8c4f451fd3e` ← unified merge `af50ef84047fe8920fa5968ee1539abed86f71c2` (PR 112 `d19f4ca5` + PR 113 `c8128e51`) on PR 111 `5edfed96807c4230176f1137a7f286d5fef3020b` / PR 110 `9d0b6b6180882fc799edd2215e4610f3d6e129ca`. Generate **refuses** those older SHAs as stale on this branch. |
| Includes | Visual-led editorial publish gate (speech optional; incomplete dialogue does not veto distinctive visuals) + Nested r-* output mirror + libass ASS short-path staging for Accel userData trees (Windows path length) + DF-86e boundary (event bounds, Whisper words on candidates, cleanExit fan-out) + accel offline B/C/D + visual parity: checkpoint-trusted window skip; Qwen merge; stage-resume ranking→library→finalize→generate_ready; longform shield+rope silent-visual parity with short fixture (no threshold weaken). Prior DF-86e: per-window Qwen `temporal/lf-wN/` ledgers; duration-normalized cache keys; nested cancel markers; admission contract; `providerBatch.ts`. Dynamic captions `ef6d8bc4f970607a4199ce1ce838d3a0abfe24c1`, chrome `5e2bb462573a7ce6adbca2c7fbcb39cbf0158e6f`, goldens `89d3db5ccbc986d9c5d8fce96c3979652ccb7b5d`, consume `4500291c8ac61ecdf39273419f87c19f348775ce`, captions `ffc04213a24c96c4f35b73e5896e3ae2950f25da`, webcam `7fd167f391c22340c2c723fb88ce8a5eb07f9694`, T3 artifact `feed6490994824ceeb92cee56e46ae5cffc30abe`. Webcam overlay fuse helper unused by Find AI until PR 120 GO. |

**Do not pin only `9e376fe8`, `ae7a5172`, `29cffe26`, `84cb09b5`, `e9f47de1`, `ecc4ed10`, `af50ef84`, `5edfed96`, `9d0b6b61`, `d170b1d0`, `d19f4ca5`, `c8128e51`, `3328e2e1`, `ef6d8bc4`, `89d3db5c`, `ffc04213`, or `4500291c`.** Runtime expected SHA is the recovery tip above (`9d308344…`). Includes visual-led publish gate (speech optional). Frozen stage-resume exe `9F73F001…` / pin `E:\streamerstipReact-df86e-stage-pin` @ `3bb5a0eb` stays untouched. Frozen accel acceptance remains on `a42249d6` / exe `CCF41402…` — do not overwrite that freeze.

**Pin worktree:** keep a **detached** checkout at this SHA (e.g. `E:\streamerstipReact-df86e-pin` via `scripts/windows/ensure-engine-pin-worktree.ps1`). Do not point runners at an attached branch worktree — set `TIPPY_STREAMERSTIP_REACT_ROOT` to the detached pin path.

**Do not merge** PR 104, PR 107, PR 110, PR 111, PR 112, or PR 113 into `main`. Pin checkout only.

Generate **refuses** when the loaded engine SHA (after junction canonicalize) is not this pin.

## R3 Find AI persist only (minimum engine)

| Field | Value |
| --- | --- |
| Branch | `cursor/r3-findai-persist-split-5aad` (PR [#104](https://github.com/TristanDMartin/streamerstipReact/pull/104)) |
| **Commit SHA** | `b74078482bc060e1b216fea581dcc05ded9b056e` |
| Incident baseline | `8ed05a12d64781f146fe07b39170d21fc5a8f65d` — R3 Live `sidecar_exit:1` (PR [#96](https://github.com/TristanDMartin/streamerstipReact/pull/96)) |

Paired desktop minimum: PR [#25](https://github.com/TristanDMartin/streamerstip-desktop/pull/25) @ `874b2ad`.

## Local checkout

Use recovery worktree `E:\streamerstipReact-longform-speech-evidence-20261214` at `9d308344…`. Do not overwrite `E:\streamerstipReact-df86e-stage-pin` @ `3bb5a0eb`. Frozen `E:\streamerstipReact-df86e-pin` stays `a42249d6` / exe `CCF41402…` — do not overwrite. `E:\streamerstipReact-unified-pin` may track the PR branch for development — runners must not use a drifted attached HEAD. Do **not** let Preview `tippy-runtime/engine` (junction `E:\tippy-vod-guard`) override it.

`scripts/windows/verify-preview-identity.ps1` reads the **first** 40-char SHA in the table above (`9d308344…`).

`scripts/windows/provision-canonical-runtime.ps1` still defaults to incident `8ed05a12` unless `-ExpectedEngineSha` is passed — pass `9d308344eac2d301031f69de5d7908e55861cfdd` when staging this unified candidate.

## Remaining local-file dependencies (documented packaging gap)

- `E:\tippy-vod-tools` speech/ocr/vision venvs (junctions)
- Host HF hub cache under `%USERPROFILE%\.cache\huggingface\hub`
- Host `ffmpeg` / `node` when not already under `tippy-runtime\bin`
- Optional YuNet face weights (`services/tippy-vod-scanner/face/yunet.onnx` or `TIPPY_YUNET_MODEL`)
- Not a customer package; developer tippy-runtime junctions only
