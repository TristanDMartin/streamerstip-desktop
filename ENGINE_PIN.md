# Canonical engine pin (PR #20 track)

| Field | Value |
| --- | --- |
| Repo | `TristanDMartin/streamerstipReact` |
| Branch | `cursor/r3-findai-persist-split-5aad` (R3 recovery; baseline incident pin was `8ed05a12` on PR [#96](https://github.com/TristanDMartin/streamerstipReact/pull/96)) |
| **Commit SHA** | `b74078482bc060e1b216fea581dcc05ded9b056e` |
| Incident baseline | `8ed05a12d64781f146fe07b39170d21fc5a8f65d` — R3 Live `sidecar_exit:1` |
| Local checkout | `E:\tippy-vod-guard` (Preview `tippy-runtime/engine` junction) |

`scripts/windows/provision-canonical-runtime.ps1` refuses to stage if HEAD ≠ this SHA.  
`scripts/windows/Invoke-TippyFp10Acceptance.ps1` expects the same SHA.

## Remaining local-file dependencies (documented packaging gap)

- `E:\tippy-vod-tools` speech/ocr/vision venvs (junctions)
- Host HF hub cache under `%USERPROFILE%\.cache\huggingface\hub`
- Host `ffmpeg` / `node` when not already under `tippy-runtime\bin`
- Optional YuNet face weights (`services/tippy-vod-scanner/face/yunet.onnx` or `TIPPY_YUNET_MODEL`): provisioned at engine `face/yunet.onnx` (SHA256 `8F2383E4DD3CFBB4553EA8718107FC0423210DC964F9F4280604804ED2552FA4`) with `opencv-contrib-python==4.10.0.84` in the tippy-vod-tools vision venv. Set `TIPPY_PYTHON` to vision `Scripts\python.exe` for the probe. Absence still falls back to motion + frame-overlay.
- Not a customer package; developer tippy-runtime junctions only
