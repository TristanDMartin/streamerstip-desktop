# 2-hour / 4-hour long-form — architecture & acceptance (document only)

**Do not** access the blocked 35GB recording. **PERF-001** remains open.

## Goals

Prove bounded sequential analysis scales past 1 hour without loading the whole file, without repeating completed windows, and without unbounded commit growth.

## Architecture requirements

| Area | Requirement |
|------|-------------|
| Windows | 45s core / 2s overlap (existing); ~168 windows @ 2h, ~335 @ 4h |
| Providers | Per-window Whisper/OCR/SigLIP/Qwen only inside window; artifacts under `longform-cache/window-N.json` + `temporal/lf-wN/` |
| Resume | Re-enter failed stage only (ranking → library → finalize → generate_ready) |
| Memory | Stream one window; release samples after each; never bind ≥8GB original into WebView |
| Dedupe | Cross-window merge + NR density budget |
| Guard | Intensive admit per spawn; customer auto-admit gated; queue when elevated |
| Disk | Source + cache + previews; plan ≥3× source free disk before start |
| Playback | Preview windows / proxy — never full-length auto-transcode |

## Fixture plans (not encoded here)

| Id | Target | Tiles | Approx size |
|----|--------|-------|-------------|
| longform-2hr | 7200 s | 24 × reaction-5min | ~30 GB |
| longform-4hr | 14400 s | 48 × reaction-5min | ~59 GB |

Concat lists already dry-run in `prepare-longform-progressive-fixtures.mjs`. Encode only after explicit GO.

## Acceptance gates (future)

Same 14-point checklist as 30/60, plus: mid-run cancel at ≥50% windows, resume wall-time ≪ full rerun, commit stay within host headroom, no silent Scout fallback when canonical requested.
