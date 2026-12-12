# Canonical engine pin (acceptance stacks)

| Field | Value |
| --- | --- |
| Repo | `TristanDMartin/streamerstipReact` |

## Mac + R4 vertical acceptance (consolidated)

Use this checkout for **one canonical clipping-first acceptance build** with desktop PR [#31](https://github.com/TristanDMartin/streamerstip-desktop/pull/31) tip (stacks #30 → #28 → R4/R3) and R4 Balanced Split pixels.

| Field | Value |
| --- | --- |
| Branch | `cursor/r4-balanced-split-render-c710` (engine PR [#107](https://github.com/TristanDMartin/streamerstipReact/pull/107), draft, stacked on PR [#104](https://github.com/TristanDMartin/streamerstipReact/pull/104)) |
| **Commit SHA** | `b437f362fb62a708af29384a145a7e4f2455d1fe` |
| Includes | PR 104 pin `b7407848` (Find AI persist / skip Director preview) + Balanced Split vertical `compositeFallback` + circular crop refine (107 head) |

**Do not merge** PR 104 or PR 107 into `main`. Pin checkout only.

## R3 Find AI persist only (minimum engine)

| Field | Value |
| --- | --- |
| Branch | `cursor/r3-findai-persist-split-5aad` (PR [#104](https://github.com/TristanDMartin/streamerstipReact/pull/104)) |
| **Commit SHA** | `b74078482bc060e1b216fea581dcc05ded9b056e` |
| Incident baseline | `8ed05a12d64781f146fe07b39170d21fc5a8f65d` — R3 Live `sidecar_exit:1` (PR [#96](https://github.com/TristanDMartin/streamerstipReact/pull/96)) |

Paired desktop minimum: PR [#25](https://github.com/TristanDMartin/streamerstip-desktop/pull/25) @ `874b2ad`.

## Local checkout

`E:\tippy-vod-guard` (Preview `tippy-runtime/engine` junction). Mac dev: wire the same SHA before Find AI / Director work.

`scripts/windows/verify-preview-identity.ps1` reads the **first** 40-char SHA in the table above (`b437f362…`).

`scripts/windows/provision-canonical-runtime.ps1` still defaults to incident `8ed05a12` unless `-ExpectedEngineSha` is passed — pass `b437f362fb62a708af29384a145a7e4f2455d1fe` when staging clipping-first acceptance.

## Remaining local-file dependencies (documented packaging gap)

- `E:\tippy-vod-tools` speech/ocr/vision venvs (junctions)
- Host HF hub cache under `%USERPROFILE%\.cache\huggingface\hub`
- Host `ffmpeg` / `node` when not already under `tippy-runtime\bin`
- Optional YuNet face weights (`services/tippy-vod-scanner/face/yunet.onnx` or `TIPPY_YUNET_MODEL`): provisioned at engine `face/yunet.onnx` (SHA256 `8F2383E4DD3CFBB4553EA8718107FC0423210DC964F9F4280604804ED2552FA4`) with `opencv-contrib-python==4.10.0.84` in the tippy-vod-tools vision venv. Set `TIPPY_PYTHON` to vision `Scripts\python.exe` for the probe. Absence still falls back to motion + frame-overlay.
- Not a customer package; developer tippy-runtime junctions only