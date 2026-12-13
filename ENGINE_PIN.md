# Canonical engine pin (acceptance stacks)

| Field | Value |
| --- | --- |
| Repo | `TristanDMartin/streamerstipReact` |

## Unified development candidate (this branch)

Phase 4 consolidation: desktop PR 31 (`88cbbe6` clipping + captions), PR 32 (`862bd3e` long-form playback), PR 33 (Find AI long-form wiring) + engine PR 112 (long-form on 111) + PR 113 (single-pass SigLIP/OCR) + DF-86 admission/pipeline fix.

| Field | Value |
| --- | --- |
| Branch | `cursor/longform-stage-resume-cc9c` (PR 122; stacked on PR 118 `a42249d6`) |
| **Commit SHA** | `591521d7147a9df44635483945788e166734f7a6` |
| Parent ancestry | PR 122 stage-resume `c649be83` ← DF-86e complete `a42249d6` ← DF-86d `29cffe26` ← DF-86c `84cb09b5` ← unified merge `af50ef84`. Generate **refuses** those older SHAs as stale on this branch. |
| Includes | DF-86e accel offline B/C/D: checkpoint-trusted window skip + recover; Qwen outcome merge into longform candidates/ranking (no threshold weaken); stage-resume ranking→library→finalize→generate_ready without providers. Prior DF-86e: per-window Qwen `temporal/lf-wN/` ledgers; duration-normalized cache keys; nested cancel markers; admission contract. Webcam overlay fuse helper unused by Find AI until PR 120 GO. |

**Do not pin only `29cffe26`, `84cb09b5`, `e9f47de1`, `ecc4ed10`, `af50ef84`, `5edfed96`, `9d0b6b61`, `d170b1d0`, `d19f4ca5`, `c8128e51`, `3328e2e1`, `ef6d8bc4`, `89d3db5c`, `ffc04213`, or `4500291c`.** Runtime expected SHA is the DF-86e stage-resume tip above (`591521d7…`). Frozen accel acceptance remains on `a42249d6` / exe `CCF41402…` — do not overwrite that freeze.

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

Prefer detached pin worktree at `591521d7…` for this stack (e.g. retarget after freeze clear). Frozen `E:\streamerstipReact-df86e-pin` stays `a42249d6` until founder GO. `E:\streamerstipReact-unified-pin` may track the PR branch for development — runners must not use a drifted attached HEAD. Do **not** let Preview `tippy-runtime/engine` (junction `E:\tippy-vod-guard`) override it.

`scripts/windows/verify-preview-identity.ps1` reads the **first** 40-char SHA in the table above (`591521d7…`).

`scripts/windows/provision-canonical-runtime.ps1` still defaults to incident `8ed05a12` unless `-ExpectedEngineSha` is passed — pass `591521d7147a9df44635483945788e166734f7a6` when staging this unified candidate.

## Remaining local-file dependencies (documented packaging gap)

- `E:\tippy-vod-tools` speech/ocr/vision venvs (junctions)
- Host HF hub cache under `%USERPROFILE%\.cache\huggingface\hub`
- Host `ffmpeg` / `node` when not already under `tippy-runtime\bin`
- Optional YuNet face weights (`services/tippy-vod-scanner/face/yunet.onnx` or `TIPPY_YUNET_MODEL`)
- Not a customer package; developer tippy-runtime junctions only
