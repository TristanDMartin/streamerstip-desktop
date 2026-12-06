# Canonical engine pin (PR #20 track)

| Field | Value |
| --- | --- |
| Repo | `TristanDMartin/streamerstipReact` |
| Branch | `cursor/tippy-guard-scanner-p0-cb23` |
| **Commit SHA** | `fc95058a03d837b7d4918fdde1e95c426d82d7c0` |
| Local checkout | `E:\tippy-vod-guard` (Preview `tippy-runtime/engine` junction) |

`scripts/windows/provision-canonical-runtime.ps1` refuses to stage if HEAD ≠ this SHA.

## Remaining local-file dependencies (documented packaging gap)

- `E:\tippy-vod-tools` speech/ocr/vision venvs (junctions)
- Host HF hub cache under `%USERPROFILE%\.cache\huggingface\hub`
- Host `ffmpeg` / `node` when not already under `tippy-runtime\bin`
- Not a customer package; developer tippy-runtime junctions only
