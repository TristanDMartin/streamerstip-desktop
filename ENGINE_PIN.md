# Canonical engine pin (acceptance stacks)

| Field | Value |
| --- | --- |
| Repo | `TristanDMartin/streamerstipReact` |

## Unified development candidate (this branch)

Phase 4 consolidation: desktop PR 31 (`88cbbe6` clipping + captions), PR 32 (`862bd3e` long-form playback), PR 33 (Find AI long-form wiring) + engine PR 112 (long-form on 111) + PR 113 (single-pass SigLIP/OCR) + DF-86 admission/pipeline fix.

| Field | Value |
| --- | --- |
| Branch | `cursor/engine-df86-admission-pipeline-a428` (on `af50ef84` unified 112+113 tip) |
| **Commit SHA** | `84cb09b5bd0e27b5f0ff7cc6e0a4f8c4f451fd3e` |
| Parent ancestry | Unified merge `af50ef84047fe8920fa5968ee1539abed86f71c2` (PR 112 `d19f4ca5` + PR 113 `c8128e51`) on PR 111 `5edfed96807c4230176f1137a7f286d5fef3020b` / PR 110 `9d0b6b6180882fc799edd2215e4610f3d6e129ca`. Generate **refuses** those SHAs as stale on this branch. |
| Includes | DF-86c: uncertain YuNet corners stay uncertain (no plurality crop); ordinary visual demote + cleanExit + YuNet∥Whisper; admission/pipeline; short ≤180s full Track A providers; longform windows attempt speech/OCR/histogram/SigLIP/YuNet/Qwen with checkpoint; single-pass SigLIP/OCR via `providerBatch.ts`; long-form `runLongformAnalysis` + `desktopLongformFindAi.ts`; Dynamic captions `ef6d8bc4f970607a4199ce1ce838d3a0abfe24c1`, chrome `5e2bb462573a7ce6adbca2c7fbcb39cbf0158e6f`, goldens `89d3db5ccbc986d9c5d8fce96c3979652ccb7b5d`, consume `4500291c8ac61ecdf39273419f87c19f348775ce`, captions `ffc04213a24c96c4f35b73e5896e3ae2950f25da`, webcam `7fd167f391c22340c2c723fb88ce8a5eb07f9694`, T3 artifact `feed6490994824ceeb92cee56e46ae5cffc30abe`. |

**Do not pin only `e9f47de1`, `ecc4ed10`, `af50ef84`, `5edfed96`, `9d0b6b61`, `d170b1d0`, `d19f4ca5`, `c8128e51`, `3328e2e1`, `ef6d8bc4`, `89d3db5c`, `ffc04213`, or `4500291c`.** Runtime expected SHA is the DF-86 follow-up tip above (`84cb09b5…`).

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

`E:\streamerstipReact-unified-pin` at the pin above (branch `cursor/engine-df86-admission-pipeline-a428`). Do **not** let Preview `tippy-runtime/engine` (junction `E:\tippy-vod-guard`) override it.

`scripts/windows/verify-preview-identity.ps1` reads the **first** 40-char SHA in the table above (`84cb09b5…`).

`scripts/windows/provision-canonical-runtime.ps1` still defaults to incident `8ed05a12` unless `-ExpectedEngineSha` is passed — pass `84cb09b5bd0e27b5f0ff7cc6e0a4f8c4f451fd3e` when staging this unified candidate.

## Remaining local-file dependencies (documented packaging gap)

- `E:\tippy-vod-tools` speech/ocr/vision venvs (junctions)
- Host HF hub cache under `%USERPROFILE%\.cache\huggingface\hub`
- Host `ffmpeg` / `node` when not already under `tippy-runtime\bin`
- Optional YuNet face weights (`services/tippy-vod-scanner/face/yunet.onnx` or `TIPPY_YUNET_MODEL`)
- Not a customer package; developer tippy-runtime junctions only
