# Canonical engine pin (PR #20 track)

| Field | Value |
| --- | --- |
| Repo | `TristanDMartin/streamerstipReact` |
| Branch | `cursor/tippy-guard-scanner-p0-cb23` |
| **Commit SHA** | `33b302543d49e44268126b6dc0fe2df7f5d07597` |
| Local checkout | `E:\tippy-vod-guard` (Preview `tippy-runtime/engine` junction) |

`scripts/windows/provision-canonical-runtime.ps1` refuses to stage if HEAD ≠ this SHA.

## Remaining local-file dependencies (documented packaging gap)

- `E:\tippy-vod-tools` speech/ocr/vision venvs (junctions)
- Host HF hub cache under `%USERPROFILE%\.cache\huggingface\hub`
- Host `ffmpeg` / `node` when not already under `tippy-runtime\bin`
- Optional YuNet face weights (`services/tippy-vod-scanner/face/yunet.onnx` or `TIPPY_YUNET_MODEL`): probe script is present by design; ONNX weights are not installed on this machine (preflight `OPTIONAL-MISSING yunet`). Current provision is reuse-only (no YuNet download; vision venv lacks `cv2`) — packaging backlog. Motion + cached-frame overlay paths cover facecam without YuNet.
- Not a customer package; developer tippy-runtime junctions only
