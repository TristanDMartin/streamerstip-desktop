# Windows acceptance, 14 December 2026

Release remains CRITICAL NO-GO. PERF-001 remains OPEN.

## Frozen candidate

Desktop 15476bcf26e8de892b6fab1dcd071530e128a922
Engine 1589eb779a8c079d79959718febd9c8529019003
SHA-256 8BEA1E2EE9D880735DD42EDE0557F2425E961810958C9317041E309A671F984F

The earlier 6e3784d candidate had an 875 ms presentation error in the 120 s preview. Shifting keyframe preroll to zero caused the offset. The second candidate preserves preroll with MP4 edit lists. Source tests before its build passed TypeScript, 314 UI tests and 238 Rust tests.

## Five-minute test

Data folder %LOCALAPPDATA%\Tippy PR39 PG2 8BEA1E2E 5min contains checks.jsonl, memory.jsonl, av.txt and canonical-preflight.json. No AI inference. Native WebView2 showed the original via asset.localhost, with no full playback copy. First presented frame 265.6 ms from video mount, 558.7 ms from starting observation before project open. This excludes initial import. First seek to 155 s took 88.1 ms. Warm seeks took 66.1 and 5.9 ms. The first seek used an empty application cache without flushing the Windows disk cache. Earlier baseline methodology differed.

The near-end seek to 298 s took 18.3 ms. Six scrub inputs took 267.2 ms total and 61.6 ms from the final input. Maximum seek frame error was 14 ms. Across 29.255 to 31.557 s, 139 frame callbacks reported zero drops. The direct player was measured separately from bounded window generation.

Window packet hashes at 30, 60, 90 and 120 s matched the source with up to 16 ms video offset and 0 ms audio packet offset. Prefetch preserved the active window. The three-file cache peaked at 404752173 bytes after completed requests and evicted two older windows. Sampled aggregate working set peaked at 1354784768 bytes including WebView2 and child processes. Private bytes peaked at 1237463040. These are sampled sums, not unique physical memory or long-duration stability evidence.

Manual trim 29.250 to 31.550 s produced a 2.300 s horizontal export with 69 frames. Three sampled frame matches were within 7.34 ms of source time. Three decoded audio waveform correlations were at least 0.9995 at zero lag. The 30 s preview had 6 ms video offset and 0.625 ms audio offset on sampled decoded content. Physical speaker/display latency was not measured. Guard telemetry was healthy at authorization. Worker containment reported limits_ok after spawn. Normal shutdown left no workers.

## 30-minute test

The isolated E:\Tippy PR39 PG2 8BEA1E2E 30min session admitted canonical analysis independently. Fixture DF534F28, 7927673491 bytes, 1802.856 s. Runtime engine matched. First bounded preview reached a frame in 1851.6 ms from observation start. Playback advanced from 29.89 s to 30.019 s on the next window and continued. Seeking to 1800 s mapped to 27.144 s in the 1772.856 s window.

The planned cancel after checkpoint index 1 stopped all workers. Two of 42 windows were saved. Provider records showed Qwen evidence construction failed in both, so neither counts as a fully successful window. Automatic approval review rejected a new desktop job for continuation. No retry or 60-minute workload was run. The checkpoint, speech files, OCR and SigLIP outputs were preserved. The stage summary was stale after cancellation. Read longform-checkpoint.json for the durable progress.

## Offline work after cancellation

An isolated scanner branch at 9d308344eac2d301031f69de5d7908e55861cfdd maps Whisper word fields to temporal evidence text, restores completed speech from cache, and updates window progress. Both saved failures reproduced offline and the corrected converter yielded 5 and 6 speech passages. No provider was called in this check. Recovery read only windows 0 and 1 and returned 52 chronological words. Scanner typecheck and 83 selected tests passed. The desktop branch corrects stale running status on cancellation. All 239 Rust tests passed. Neither change is in the frozen candidate.

The current checkpoint would skip Qwen for both saved windows on ordinary resume. A future authorized recovery must explicitly address those failed provider stages while preserving successful work. No change to the active engine pin, release, merge or deployment.