# Canonical engine pin (acceptance stacks)

| Field | Value |
| --- | --- |
| Repo | `TristanDMartin/streamerstipReact` |

## Unified development candidate (this branch)

Phase 4 consolidation: desktop PR 31 (`88cbbe6` clipping + captions), PR 32 (`862bd3e` long-form playback), PR 33 (Find AI long-form wiring). Offline candidate only — no merge/deploy.

| Field | Value |
| --- | --- |
| Branch | `cursor/longform-analysis-windows-a428` (engine PR [#111](https://github.com/TristanDMartin/streamerstipReact/pull/111), stacked on PR [#110](https://github.com/TristanDMartin/streamerstipReact/pull/110)) |
| **Commit SHA** | `5edfed96807c4230176f1137a7f286d5fef3020b` |
| Parent | `9d0b6b6180882fc799edd2215e4610f3d6e129ca` — PR 110 nomination fixes. Generate **refuses** this SHA as stale on this branch. |
| Includes | Long-form `runLongformAnalysis` + desktop Find AI hook (`desktopLongformFindAi.ts`) on PR 110 `9d0b6b61` ancestry: Dynamic captions `ef6d8bc4f970607a4199ce1ce838d3a0abfe24c1`, chrome `5e2bb462573a7ce6adbca2c7fbcb39cbf0158e6f`, goldens `89d3db5ccbc986d9c5d8fce96c3979652ccb7b5d`, consume `4500291c8ac61ecdf39273419f87c19f348775ce`, captions `ffc04213a24c96c4f35b73e5896e3ae2950f25da`, webcam `7fd167f391c22340c2c723fb88ce8a5eb07f9694`, T3 artifact `feed6490994824ceeb92cee56e46ae5cffc30abe`. |

**Do not pin only `9d0b6b61`, `d170b1d0`, `3328e2e1`, `ef6d8bc4`, `89d3db5c`, `ffc04213`, or `4500291c`.** Runtime expected SHA is PR 111 HEAD above (`5edfed96…`).

**Do not merge** PR 104, PR 107, PR 110, or PR 111 into `main`. Pin checkout only.

Generate **refuses** when the loaded engine SHA (after junction canonicalize) is not this pin.

## R3 Find AI persist only (minimum engine)

| Field | Value |
| --- | --- |
| Branch | `cursor/r3-findai-persist-split-5aad` (PR [#104](https://github.com/TristanDMartin/streamerstipReact/pull/104)) |
| **Commit SHA** | `b74078482bc060e1b216fea581dcc05ded9b056e` |
| Incident baseline | `8ed05a12d64781f146fe07b39170d21fc5a8f65d` — R3 Live `sidecar_exit:1` (PR [#96](https://github.com/TristanDMartin/streamerstipReact/pull/96)) |

Paired desktop minimum: PR [#25](https://github.com/TristanDMartin/streamerstip-desktop/pull/25) @ `874b2ad`.

## Local checkout

`E:\streamerstipReact-longform-analysis` at the pin above (or `E:\streamerstipReact` when that worktree matches). Do **not** let Preview `tippy-runtime/engine` (junction `E:\tippy-vod-guard`) override it.

`scripts/windows/verify-preview-identity.ps1` reads the **first** 40-char SHA in the table above (`5edfed96…`).

`scripts/windows/provision-canonical-runtime.ps1` still defaults to incident `8ed05a12` unless `-ExpectedEngineSha` is passed — pass `5edfed96807c4230176f1137a7f286d5fef3020b` when staging this wiring branch.

## Remaining local-file dependencies (documented packaging gap)

- `E:\tippy-vod-tools` speech/ocr/vision venvs (junctions)
- Host HF hub cache under `%USERPROFILE%\.cache\huggingface\hub`
- Host `ffmpeg` / `node` when not already under `tippy-runtime\bin`
- Optional YuNet face weights (`services/tippy-vod-scanner/face/yunet.onnx` or `TIPPY_YUNET_MODEL`)
- Not a customer package; developer tippy-runtime junctions only
