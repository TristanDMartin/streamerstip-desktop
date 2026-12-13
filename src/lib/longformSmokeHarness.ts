import { PREVIEW_WINDOW_MS } from "./previewWindow";
import { planMultiWindowSmoke } from "./previewWindowCache";

/** Authorized smoke fixtures (metadata only — do not open 35GB/FP10). */
export const REACTION_5MIN_PATH =
  "E:\\Tippy-Test-Media\\fixtures\\gameplay\\reaction-5min.mp4";
export const REACTION_5MIN_STREAMCOPY_PATH =
  "E:\\Tippy-Test-Media\\t3-fixtures\\fresh-segment-test\\reaction-5min-60to210-streamcopy.mp4";

/** From Tippy-Test-Media jobs/reaction-5min/job.json (no media probe this turn). */
export const REACTION_5MIN_DURATION_MS = 300_476;
/** Stream-copy is ~150.455 s per Track A docs; use 150_455 for planning. */
export const REACTION_STREAMCOPY_DURATION_MS = 150_455;

export type SmokeStepId =
  | "full_duration"
  | "play_past_120s"
  | "auto_window_transition"
  | "seek_forward_cross_window"
  | "seek_back_cross_window"
  | "rapid_scrub"
  | "paused_seek"
  | "resume_position"
  | "av_sync_check"
  | "manual_trim_cross_window"
  | "near_end_playback"
  | "guard_safe_resources";

export type SmokeStep = {
  id: SmokeStepId;
  title: string;
  expected: string;
  sourceMs?: number;
  offlineVerifiable: boolean;
};

export type LongformSmokePlan = {
  fixtureLabel: string;
  sourcePath: string;
  sourceDurationMs: number;
  windowMs: number;
  windowStartsMs: number[];
  steps: SmokeStep[];
};

export function buildReaction5minSmokePlan(): LongformSmokePlan {
  const windowStartsMs = planMultiWindowSmoke({
    sourceDurationMs: REACTION_5MIN_DURATION_MS,
    windowMs: PREVIEW_WINDOW_MS,
  });
  return {
    fixtureLabel: `reaction-5min (${windowStartsMs.length} windows @ ${PREVIEW_WINDOW_MS / 1000}s)`,
    sourcePath: REACTION_5MIN_PATH,
    sourceDurationMs: REACTION_5MIN_DURATION_MS,
    windowMs: PREVIEW_WINDOW_MS,
    windowStartsMs,
    steps: [
      {
        id: "full_duration",
        title: "Full duration shown",
        expected: `Scrubber max ≈ ${REACTION_5MIN_DURATION_MS} ms (probe), not ${PREVIEW_WINDOW_MS}`,
        offlineVerifiable: true,
      },
      {
        id: "play_past_120s",
        title: "Playback past first window",
        expected: `Play crosses ${PREVIEW_WINDOW_MS} without silent stop`,
        sourceMs: PREVIEW_WINDOW_MS,
        offlineVerifiable: true,
      },
      {
        id: "auto_window_transition",
        title: "Auto window transition",
        expected: `Element end at window 0 prepares start ${windowStartsMs[1] ?? PREVIEW_WINDOW_MS}`,
        sourceMs: windowStartsMs[1],
        offlineVerifiable: true,
      },
      {
        id: "seek_forward_cross_window",
        title: "Forward cross-window seek",
        expected: "Seek 180000 → prepare window 180000",
        sourceMs: 180_000,
        offlineVerifiable: true,
      },
      {
        id: "seek_back_cross_window",
        title: "Backward cross-window seek",
        expected: "From mid-source seek to 15000 → prepare 15000",
        sourceMs: 15_000,
        offlineVerifiable: true,
      },
      {
        id: "rapid_scrub",
        title: "Rapid scrubbing",
        expected: "Latest seek wins; stale prepares rejected",
        offlineVerifiable: true,
      },
      {
        id: "paused_seek",
        title: "Paused seek",
        expected: "Seek while paused stays paused after prep",
        sourceMs: 200_000,
        offlineVerifiable: true,
      },
      {
        id: "resume_position",
        title: "Resume position accuracy",
        expected: "After prep, playhead/sourceMs match requested timestamp ±1 frame",
        offlineVerifiable: true,
      },
      {
        id: "av_sync_check",
        title: "A/V sync check",
        expected: "Audible + visible motion aligned after a window transition",
        offlineVerifiable: false,
      },
      {
        id: "manual_trim_cross_window",
        title: "Manual trim across windows",
        expected: "In/out spanning e.g. 90000–150000 stay source-relative",
        sourceMs: 90_000,
        offlineVerifiable: true,
      },
      {
        id: "near_end_playback",
        title: "Near-end playback",
        expected: `Play near ${REACTION_5MIN_DURATION_MS - 5_000}; end is source_ended`,
        sourceMs: REACTION_5MIN_DURATION_MS - 5_000,
        offlineVerifiable: true,
      },
      {
        id: "guard_safe_resources",
        title: "Guard-safe resource use",
        expected: "Guard Normal; only bounded create_preview_window; no full proxy",
        offlineVerifiable: false,
      },
    ],
  };
}

export function buildStreamcopySmokePlan(): LongformSmokePlan {
  const windowStartsMs = planMultiWindowSmoke({
    sourceDurationMs: REACTION_STREAMCOPY_DURATION_MS,
    windowMs: PREVIEW_WINDOW_MS,
  });
  return {
    fixtureLabel: `reaction-5min-60to210-streamcopy (~150s, ${windowStartsMs.length} windows)`,
    sourcePath: REACTION_5MIN_STREAMCOPY_PATH,
    sourceDurationMs: REACTION_STREAMCOPY_DURATION_MS,
    windowMs: PREVIEW_WINDOW_MS,
    windowStartsMs,
    steps: buildReaction5minSmokePlan().steps.map((step) => ({
      ...step,
      expected: step.expected.replace(
        String(REACTION_5MIN_DURATION_MS),
        String(REACTION_STREAMCOPY_DURATION_MS),
      ),
    })),
  };
}

export function formatSmokeChecklist(plan: LongformSmokePlan): string {
  const lines = [
    `# Long-form smoke checklist — ${plan.fixtureLabel}`,
    "",
    `- Source: \`${plan.sourcePath}\``,
    `- DurationMs: ${plan.sourceDurationMs}`,
    `- WindowMs: ${plan.windowMs}`,
    `- Window starts: ${plan.windowStartsMs.join(", ")}`,
    "",
    "| Step | Expected | Offline? | Result |",
    "| --- | --- | --- | --- |",
  ];
  for (const step of plan.steps) {
    lines.push(
      `| ${step.title} | ${step.expected} | ${step.offlineVerifiable ? "yes" : "in-app"} | |`,
    );
  }
  return `${lines.join("\n")}\n`;
}
