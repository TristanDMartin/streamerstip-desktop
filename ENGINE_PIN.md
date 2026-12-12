# Canonical engine pin (acceptance stacks)

| Field | Value |
| --- | --- |
| Repo | `TristanDMartin/streamerstipReact` |

## Mac + R4 vertical acceptance (consolidated)

Use this checkout for **one canonical clipping-first acceptance build** with desktop PR [#31](https://github.com/TristanDMartin/streamerstip-desktop/pull/31) tip (stacks #30 → #28 → R4/R3) and R4 Balanced Split / Floating assembly.

| Field | Value |
| --- | --- |
| Branch | `cursor/r4-webcam-recording-profile-6f96` (engine PR [#110](https://github.com/TristanDMartin/streamerstipReact/pull/110), stacked on PR [#107](https://github.com/TristanDMartin/streamerstipReact/pull/107)) |
| **Commit SHA** | `d170b1d05b0fdf1087abb0fdbea86a1c228acda0` |
| Parent | `3328e2e1b1ab4a0e66fa6a8d8736dbefa105ac76` — Find AI honesty. Generate **refuses** this SHA as stale. |
| Includes | PR **110** YuNet detection states and analysis cache identity `d170b1d0` on honesty `3328e2e1` + Dynamic captions `ef6d8bc4f970607a4199ce1ce838d3a0abfe24c1` + previous goldens `89d3db5ccbc986d9c5d8fce96c3979652ccb7b5d` + flush-tangent webcam edge `5e2bb462` + compositionSpec consume `4500291c8ac61ecdf39273419f87c19f348775ce` **and** caption ingest `ffc04213a24c96c4f35b73e5896e3ae2950f25da`. Webcam ancestry `7fd167f3`. T3 motion lock `feed6490` is an artifact, **not** a silent runtime override. |

**Do not pin only `3328e2e1`, `ef6d8bc4`, `89d3db5c`, `ffc04213`, or `4500291c`.** Runtime expected SHA is PR 110 HEAD above (`git merge-base --is-ancestor 3328e2e1 HEAD`, `--is-ancestor ef6d8bc4 HEAD`, `--is-ancestor 89d3db5c HEAD`, `--is-ancestor ffc04213 HEAD`, and `--is-ancestor 4500291c HEAD` on that checkout).

**Do not merge** PR 104, PR 107, or PR 110 into `main`. Pin checkout only.

Generate **refuses** when the loaded engine SHA (after junction canonicalize) is not this pin. Last-session miss: debug `tippy-runtime/engine` → `E:\tippy-vod-guard` HEAD `feed6490994824ceeb92cee56e46ae5cffc30abe`.

## R3 Find AI persist only (minimum engine)

| Field | Value |
| --- | --- |
| Branch | `cursor/r3-findai-persist-split-5aad` (PR [#104](https://github.com/TristanDMartin/streamerstipReact/pull/104)) |
| **Commit SHA** | `b74078482bc060e1b216fea581dcc05ded9b056e` |
| Incident baseline | `8ed05a12d64781f146fe07b39170d21fc5a8f65d` — R3 Live `sidecar_exit:1` (PR [#96](https://github.com/TristanDMartin/streamerstipReact/pull/96)) |

Paired desktop minimum: PR [#25](https://github.com/TristanDMartin/streamerstip-desktop/pull/25) @ `874b2ad`.

## Local checkout

`E:\streamerstipReact` at the pin above. Do **not** let Preview `tippy-runtime/engine` (junction `E:\tippy-vod-guard`) override it.

`scripts/windows/verify-preview-identity.ps1` reads the **first** 40-char SHA in the table above (`d170b1d0…`).

`scripts/windows/provision-canonical-runtime.ps1` still defaults to incident `8ed05a12` unless `-ExpectedEngineSha` is passed — pass `d170b1d05b0fdf1087abb0fdbea86a1c228acda0` when staging clipping-first acceptance.

## Remaining local-file dependencies (documented packaging gap)

- `E:\tippy-vod-tools` speech/ocr/vision venvs (junctions)
- Host HF hub cache under `%USERPROFILE%\.cache\huggingface\hub`
- Host `ffmpeg` / `node` when not already under `tippy-runtime\bin`
- Optional YuNet face weights (`services/tippy-vod-scanner/face/yunet.onnx` or `TIPPY_YUNET_MODEL`): provisioned at engine `face/yunet.onnx` (SHA256 `8F2383E4DD3CFBB4553EA8718107FC0423210DC964F9F4280604804ED2552FA4`) with `opencv-contrib-python==4.10.0.84` in the tippy-vod-tools vision venv. Set `TIPPY_PYTHON` to vision `Scripts\python.exe` for the probe. Absence still falls back to motion + frame-overlay.
- Not a customer package; developer tippy-runtime junctions only
