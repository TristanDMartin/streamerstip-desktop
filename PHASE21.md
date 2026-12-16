# Tippy Studio | Phase 2.1 consolidated proposal

**Offline source candidate only. PERF-001 OPEN. Release CRITICAL NO-GO. No multi-hour clearance.**

## Identity and isolation

- Desktop fcb6521bdd604919d4868cb2544dcfb2416221be in E:\tippy-memory-21-20261215, branch local/memory-21-20261215. Based on accepted 70d0ff63 with export association behavior ported from 7d97d51. No experimental integrations.
- Pinned engine eddbd49cf57d026d4be4dc10c90b4252e9bccff5 in E:\tippy-phase2-engine-20261215, continuing 4cf9e6e0.
- Founder desktop 70d0ff63d7a46e54fc57d3902fcfe962c5877d56 and engine 9d308344eac2d301031f69de5d7908e55861cfdd unchanged. Verified SHA-256 53A17C5F40D40B6BDF77CB7F5B4349190310786C36E75BF4B4180AB58CE4FD0A. PID 99552 remained responsive. No new executable built, no new provider calls. No founder feedback supplied. Keep usability notes separate by task, expected behavior, actual behavior, timestamp and severity.

## Memory attribution

Existing TW60 medians without Python rose from 631 to 1,668 MiB. Historical post-processing host private memory was about 1,226 MiB. Current Windows Get-Process and CIM snapshots in the separate founder profile show host 6.00 then 5.97 MiB and 356 handles in both. Six WebView2 processes totaled about 316 MiB at first sampling. These observations cannot substitute for matched active measurements. Execution policy stayed intact.

Confirmed allocation and work sources in code

- The 250 ms scanner wait loop cloned available progress and repeatedly reported 45%. The 180 ms report throttle permitted unchanged project reload, parse, touch, serialization and save without snapshot, followed by a job event. The frontend listener can schedule a workspace and open-project refresh. The new per-job gate publishes that milestone once. Independent cancellation polling, Guard provider visibility and final transitions remain. Drop the admission Project immediately after copying its owner.
- Sidecar stdout is capped at 65,536 bytes. Progress overwrites the current value. Worker completion removes the running entry. Host metric process handles and enumeration snapshot have close paths. Project drain gates are keyed by project, not by window. No evidence establishes an unbounded IPC queue, leaked handles or individual allocator as the cause. Historical logs lack object-level traces.
- The scanner formerly retained complete window objects and rebuilt checkpoint metadata each time. It now retains summaries, provider records and IDs during analysis. It writes 16 summaries per serialization page with a finally-close and atomic publication. It reloads one artifact at a time for final collection and checks window identity, ranges and ordered IDs. The summary index, complete checkpoint read and final ranking still scale with result count. Total checkpoint rewrite traffic grows quadratically. No constant-memory claim for finalization.
- Optional Cargo feature allocation-probe records Unix milliseconds, PID, phase, live requested Rust bytes, live block count and cumulative allocation request bytes in scanner-work/rust-allocations.csv every five seconds during waiting, at worker exit and ingestion. Match timestamps with Windows private bytes, handles and WebView2. Rising live Rust allocations indicate retained allocations, not necessarily leaks. Flat live counts alongside rising private bytes require heap tracing for capacity, fragmentation, non-Rust allocations or mapped regions. The counters alone cannot distinguish those cases. Require complete telemetry. No Windows policy changes.

## Offline measurements

TW60 saved metadata only. Additional blocks shift timestamps and namespace IDs. Density four repeats independent identities to stress collections. Each run serializes every checkpoint, reloads the final checkpoint and artifacts, checks identity errors, deduplicates and projects library rows. No live media or fabricated durations.

|Windows|Density|Raw|Unique|Recommended|Largest window rows|Checkpoint bytes|Final JS heap delta bytes|
|---:|---:|---:|---:|---:|---:|---:|---:|
|84|1|641|489|6|12|69,990|648,336|
|168|1|1,282|978|12|12|140,139|1,037,864|
|336|1|2,564|1,956|24|12|281,119|1,478,000|
|336|4|10,256|7,824|96|48|1,007,068|7,829,632|

V8 deltas are single post-GC readings with results in scope, sensitive to collection and JIT behavior. They exclude native and GPU allocations. The TW60 catalog contains 284 encounters plus one source and two exports. The UI test checked all pages, at most 24 cards, zero heavy-source players, and the separate 1,000-item test checked one-player switching and cleanup.

Both TypeScript checks passed. Scanner 95/95, provider tests 4/4, standalone Rust 2/2, comparison harness 1/1. Node 26 storage initially caused four UI failures. With jsdom storage the full UI suite passed 315/316. Corrected the TW60 assertion to require the actual heavy-source offline UI and both tests in that file passed. Full suite not re-run after that correction. Full Cargo/Tauri integration tests remain before a native session. Windows script policy unchanged.

## Proposed bounded native session | separate authorization required

1. Finish founder testing, use independent test profiles, run full offline Rust integration checks and verify exact executable SHA, loaded engine, permissions, Guard authorization, containment and telemetry per arm. Keep founder files untouched. No concurrent workload. Sole fixture E:\Tippy-Test-Media\fixtures\gameplay\reaction-5min.mp4. Match SHA-256 and source metadata against its approved record before each arm. Stop if identity cannot be established.
2. Use one separately authorized baseline and one optimized first start serially. Baseline uses the accepted processing logic with measurement-only instrumentation applied in isolation. Never use the founder profile. Keep identical hardware, power mode, model revisions, settings, prompts, provider order, frame transforms and window planning. Use fresh output paths and matched OS cache state. Reject cold/warm mismatches. Hash each frozen binary and record instrumented source revisions. No retries. Report order bias and single-pair limitations.
3. Require at least 8 GiB free RAM, physical and commit below 70%, Normal Guard and at least 6,000 MiB free VRAM before Qwen. Retain stricter existing limits. Check free space for two isolated outputs, caches, logs and Guard reserve. Observed total RAM 31.9 GiB, free 15.2 GiB and E drive free 102.1 GiB during development only. Previously measured peak aggregate private 8.34 GiB and system VRAM 6,825 MiB. These are planning figures. Recheck at admission.
4. Sample 60 s idle, every five seconds during work and 120 s after cleanup. Record Windows process start identities, private bytes, working sets, handles, file handles where available, system commit, VRAM, CPU, active providers, checkpoints, event count and Rust counters. Match like phases, excluding initial model warm-up. Proposed screening limits are at least five matched post-warm-up observations, last-three median private growth <=64 MiB over first three, slope <=5 MiB/window, settled aggregate <=128 MiB above matched idle, live Rust growth <=16 MiB and handles <=10 above idle with no steady upward trend. Require worker exit, zero orphan processes, no new persistent file locks, Guard Normal, no missed telemetry. Preserve previous WebView2 limits. Insufficient observations mean inconclusive. No extrapolated multi-hour approval.
5. Split initialization, extraction including reuse copies, JPEG decoding, remaining preprocessing, generation, output decoding and wall time. Current generation measurements are host timings. Add matched GPU event timing or synchronization in diagnostic arms before claiming device execution time. Keep pixel cache at 16 MiB and extraction index at 64 entries per invocation. Experimental serial lease defaults to two ready windows, maximum four, admission per window and release in finally. It is disconnected from production. No live cross-window residency until watchdog expiry, containment and resource release are verified.
6. Run node scripts/windows/compare-phase21.mjs baseline.json optimized.json over two explicit recorded manifests. The neighboring unit test documents the schema. The comparator checks matched hashes and counts, complete runs, independent sessions and required timings. Compute evidence digest over sorted unique source-relative IDs, frame times and RGB hashes. Output digest covers canonical clip bounds, outcomes, provider evidence, text and recommendations, excluding volatile times, paths, scores added solely for presentation and exact duplicate rows. Inspect discrepancies before claiming equivalence. Require lower total time without quality loss. Compare to real time as a separate target. No acceleration measured yet.
7. Stop on any refusal, missing evidence, material regression or safety violation. Preserve evidence. No auto-retry. No two-hour or four-hour testing.

## Independent quality and composition proposal

Obtain creator-approved varied footage and labels from reviewers who have not seen the proposed results. No labels were supplied. Lock source hashes, event ID, event type, hook, context start, payoff, resolution, reaction, commentary, publishability and reviewer before scoring. Include quiet visual discoveries, horror, comedy, competitive play and ordinary negatives. Hold out entire recordings. Measure one-to-one matches at temporal IoU >=0.5, precision, recall, missed and incorrect IDs, top-eight publishability, cut error and creator edit burden by genre. The revised ranker excludes unsupported payoff credit, penalizes long tails and lets distinct identified events overlap. It does not promote new recommendations.

For separately approved circular, rectangular and absent camera fixtures, annotate real outlines and protected HUD regions at beginning, middle and end. Compare both aspect ratios, full gameplay visibility, mask edge clipping, no fabricated crops, fallback on conflict, dynamic word boundaries and rendered A/V alignment within one frame. Invalid geometry now fails closed in the planner as well as detection. Keep professional render claims pending native review.

## Separate integration backlog

Use a versioned creator, source, moment, edit revision and export hash contract. Twitch adapters deduplicate remote IDs and handle revoked scopes. OBS markers map monotonic time to finalized files. Rate-limit authorized chatbot suggestions without processing authority. StreamReady checks local media, mask and caption readiness. Planner sync uses revision preconditions and explicit timezone. Mobile approvals bind expiring previews to the exact export revision and invalidate after edits. Test duplicate delivery, revocation, offline conflicts and stale approval with disconnected fixtures. No integrations, uploads, publication or credentials in this candidate.
