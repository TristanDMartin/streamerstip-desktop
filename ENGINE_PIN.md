# Canonical engine pin (acceptance stacks)

| Field | Value |
| --- | --- |
| Repo | `TristanDMartin/streamerstipReact` |

## Unified development candidate (this branch)

Phase 4 consolidation: desktop PR 31 (`88cbbe6` clipping + captions), PR 32 (`862bd3e` long-form playback), PR 33 (Find AI long-form wiring) + engine PR 112 (long-form on 111) + PR 113 (single-pass SigLIP/OCR) + DF-86 admission/pipeline fix.

| Field | Value |
| --- | --- |
| Branch | `cursor/engine-df86d-cancel-resume-a428` (PR 118; on DF-86c `84cb09b5`) |
| **Commit SHA** | `29cffe26031e799177f1e2a06101c0e74e5c1423` |
| Parent ancestry | DF-86c `84cb09b5bd0e27b5f0ff7cc6e0a4f8c4f451fd3e` ← unified merge `af50ef84` (PR 112+113) on PR 111 / 110. Generate **refuses** those SHAs as stale on this branch. |
| Includes | DF-86d: cancel `exitReason` vs crash recovery; longform Qwen in-memory evidence (no empty cache ENOENT); checkpoint status cancelled on interrupt; offline longform lifecycle harness. DF-86c uncertain YuNet; ordinary visual demote; admission/pipeline; short ≤180s Track A; longform windows + checkpoint; `providerBatch`; `runLongformAnalysis` / `desktopLongformFindAi`. |

**Do not pin only `84cb09b5`, `e9f47de1`, `ecc4ed10`, `af50ef84`, `5edfed96`, `9d0b6b61`, `d170b1d0`, `d19f4ca5`, `c8128e51`, `3328e2e1`, `ef6d8bc4`, `89d3db5c`, `ffc04213`, or `4500291c`.** Runtime expected SHA is the DF-86d tip above (`29cffe26…`).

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

`E:\streamerstipReact-unified-pin` at the pin above (branch `cursor/engine-df86d-cancel-resume-a428`). Do **not** let Preview `tippy-runtime/engine` (junction `E:\tippy-vod-guard`) override it.

`scripts/windows/verify-preview-identity.ps1` reads the **first** 40-char SHA in the table above (`29cffe26…`).

`scripts/windows/provision-canonical-runtime.ps1` still defaults to incident `8ed05a12` unless `-ExpectedEngineSha` is passed — pass `29cffe26031e799177f1e2a06101c0e74e5c1423` when staging this unified candidate.

## Remaining local-file dependencies (documented packaging gap)

- `E:\tippy-vod-tools` speech/ocr/vision venvs (junctions)
- Host HF hub cache under `%USERPROFILE%\.cache\huggingface\hub`
- Host `ffmpeg` / `node` when not already under `tippy-runtime\bin`
- Optional YuNet face weights (`services/tippy-vod-scanner/face/yunet.onnx` or `TIPPY_YUNET_MODEL`)
- Not a customer package; developer tippy-runtime junctions only
