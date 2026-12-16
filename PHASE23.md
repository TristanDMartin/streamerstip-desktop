# Tippy Studio Phase 2.3 | Windows offline evidence

PERF-001 OPEN. Release CRITICAL NO-GO. No live arms left. Only duplicate elimination and frame extraction are accepted performance changes. The founder workflow remains available.

## Guard

The native resource classifier considers physical memory, commit and available memory. Windows CPU is collected separately from GetSystemTimes. Desktop policy also considers CPU and profile. The refresh hook previously replaced its decision when a native snapshot arrived. A separate helper also classified CPU holds as elevated while the active UI classified them high. Combining the stricter state at the UI boundary now preserves desktop holds through native Normal updates and cooldown, and keeps emergency and recovery protections. The native snapshot alone still cannot establish combined admission. Logs separate the sources, CPU reading, policy thresholds, transitions and unconfirmed worker action.

Replaying the recorded events found 16 samples grouped into five episodes in A (windows 1, 3, 4, 5, 7) and nine into three in B (2, 3, 6). Episodes spanned about 15-20 seconds between speech and histogram milestones. Sampling a hold repeatedly does not mean a worker stopped repeatedly. The ordinary decision blocks new work. Critical pressure has a separate emergency stop path. Startup process containment is unrelated. The records lack raw CPU/profile history and OS worker pause acknowledgments. CPU accuracy, freshness and lost execution time cannot be recovered. For streaming_safe the policy suspends at 70%, recovers at or below 55% after at least 10 seconds and treats 98% as critical. Do not assume that profile for historical episodes.

## Sustained speed

Saved evidence audit in scanner scripts/phase22-audit.mjs passed. It protects 52 to 41 distinct results, 41 ordered sequences, 164 frames, 208 transcript words, two recommendations, cache bounds and worker reclamation. Overall 891.962 to 712.468 seconds includes first window 339.807 to 140.153. Compare windows 2-7 separately below. Categories overlap.

| Seconds | A | B |
| --- | ---: | ---: |
| Wall | 552.155 | 572.315 |
| SigLIP | 54.376 | 80.809 |
| Qwen | 397.148 | 389.412 |
| Qwen host generation | 278.645 | 276.947 |
| Initialization | 70.026 | 76.855 |
| Extraction | 33.416 | 21.740 |
| RGB | 0.256 | 0.892 |
| Processor host | 1.679 | 1.694 |
| Speech | 41.692 | 43.345 |
| OCR | 55.891 | 55.744 |

SigLIP alone rose from 9.789 to 33.052 seconds in the last window. Investigate startup, transfer and contention there first. Qwen generation still dominates. The offline image cache keeps independent PIL copies, closes evictions and avoids repeated RGB byte serialization. In a saved-frame CPU comparison 0.327149 became 0.209230 seconds with 58 hits each and identical pixels. Peak accounted pixel payload was 15,925,248 bytes within 16 MiB and 64 entries. This excludes object overhead, I/O and GPU work. No cross-window live model residency, inference removal or quality changes. Keep model leasing experimental until serial ownership, release on failure and VRAM headroom are proven.

## Memory

The allocation-probe build records phase-memory.jsonl with timestamped process tree private bytes, Rust live bytes and blocks, scanner identity, marker time, collection bounds and completeness. Node adds heap and external memory. Markers cover window start, provider orchestration, extraction, FFmpeg close, model loading, Qwen generation, provider completion, persisted checkpoint, finalization and inter-window transition. The transition is a boundary sample without added idle delay. Pair with periodic worker peaks. A process that exits before collection cannot be reconstructed.

Run node phase23-memory.mjs on one session file per arm. It excludes the first window, rejects missing or repeated transitions, incomplete samples and collection delays over 250 ms, and reports linear MiB/window slopes. Worker grouping uses scanner PID and process names. Verify the remaining PIDs against persistent desktop and WebView2 identities before interpreting retention. Rust live allocations overlap private bytes. Historical 17.68 aggregate versus 0.73 persistent MiB/window used only four comparable samples. Neither establishes safety.

Synthetic metadata runs at 84, 168, 336, 672 and 1344 windows included density stress. At 672 and 1344 windows distinct counts were 3912 and 7824, serialized checkpoint sizes 563591 and 1131505 bytes, and final heap deltas 2995216 and 8237256 bytes. These are metadata observations only. Longer runs sampled serialization every 16 windows.

## Proposed bounded comparison requiring fresh authorization

Use one approved short source yielding at least 14 windows, capped at 16 windows per arm. Stop if the input cannot meet the sample requirement. Use identical new instrumentation and Guard corrections in both arms with the accepted component changes held fixed. Vary only the RGB implementation. Freeze hashes, pin, profile, model files, decoding parameters, source fingerprint and order first. Use separate empty profiles and identical read-only model caches. Start each arm with fresh workers, no resident model, identical ordered filesystem pre-read of approved inputs and model files, and matched idle sampling. Record cache state and reject unmatched starts. Do not flush system caches. One randomized pair is exploratory.

Require independent admission, containment, fresh CPU and memory telemetry, both policy and native Normal, at least 8 GiB available RAM, physical and commit below 70%, adequate disk and measured VRAM headroom under unchanged Guard limits. Keep AC power and GPU settings fixed. No parallel workloads. Stop on safety refusal, incomplete containment or material failure. No retries. Compare post-first-window wall time, median and tail latency, provider timings, host transfer, worker startup and exit, peaks, checkpoint continuity and evidence hashes. Require at least 12 matched transitions, aggregate trend at most 5 MiB/window, worker exit and settled return to matched baseline. Report dispersion and per-window differences. Withhold claims if results depend on one outlier or uncertainty crosses the threshold.

## Independent quality

phase23-references.csv is an empty recruitment matrix. Zero independent recordings scored. The known benchmark predictions were already exposed. Obtain permitted varied gameplay and have reviewers mark the full source before seeing suggestions using the engine scripts/tippy-blind-review.html. Include ordinary negative spans. Adjudicate uncertainty and verify the source hash independently. From the scanner directory run node --experimental-strip-types scripts/editorial23.ts freeze judgments.json SOURCE_SHA256 locked.json and then score with the same command prefix followed by score locked.json predictions.json. Preserve the original label digest separately. Predictions must carry sourceSha256 and rows with id, outcome, startSec and endSec.

Use one-to-one temporal IoU of at least 0.5. Report matched, missed, incorrect, duplicate and negative overlaps by category plus precision, recall and signed boundary errors. Source ratings cannot establish rendered readiness. For separately authorized exports use phase23-composition.csv for ten blinded horizontal and vertical cases. Compare actual source pixels before, during and after layout changes. Preserve gameplay action and HUD, inspect dynamic caption timing and occlusion, complete sentences, sync and frame boundaries at both ends. A silent clip must have no fabricated dialogue. Review opening, context, payoff, ending and edits needed independently. Return playable files and hashes only after authorized generation. Creator integration proposals remain separate in CREATOR-TRACK.md.

## Regression results and source identities

Desktop source 3afa5415e27047a005fc0938b1aa3caf3402cec7 at E:/tippy23-desktop. Engine pin 6865cb5a58eeeb75e630e533a4da14a5ed314a7f at E:/tippy23-engine. Both on isolated local/phase23-offline branches. This report follows the source commit.

Frontend typecheck and production assets passed. Desktop 317/317, allocation-probe Rust 244/244, selected scanner 99/99 plus scanner typecheck, Python cache 4/4 and pixel 2/2, memory analyzer 2/2. Total 668 passing tests across these suites. Saved audit and reviewer script syntax passed. Initial Rust compile required frontend assets, resolved by building those assets. No Phase 2.3 runtime identity or native acceptance claimed.

Founder E:/Tippy-Hands-On-70d0ff63/tippy-studio-p0-first60.exe SHA-256 rechecked 53A17C5F40D40B6BDF77CB7F5B4349190310786C36E75BF4B4180AB58CE4FD0A.
