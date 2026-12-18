import { MEDIA_ANALYSIS_WINDOW_SEC } from "./longformAnalysisConstants";

/**
 * Mirrors engine shouldUseLongformFindAi / LONGFORM_FIND_AI_MIN_DURATION_SEC.
 * Short Track A fixtures (150.455 s) stay on the full provider pipeline.
 */
export const LONGFORM_FIND_AI_MIN_DURATION_SEC = 180;

export function shouldUseLongformFindAi(durationSec: number): boolean {
  if (!(durationSec > 0) || !Number.isFinite(durationSec)) return false;
  if (durationSec <= LONGFORM_FIND_AI_MIN_DURATION_SEC) return false;
  const stepSec = MEDIA_ANALYSIS_WINDOW_SEC - 2;
  return durationSec > stepSec;
}

export type LongformProgressEvent =
  | {
      type: "admission";
      decision: {
        level: string;
        pauseIntensive: boolean;
        allowIntensiveResume: boolean;
        reasons: string[];
        emergencyStop: boolean;
      };
    }
  | { type: "resumed"; lastCompletedIndex: number; remaining: number }
  | {
      type: "window_start";
      index: number;
      total: number;
      window?: { startSec: number; endSec: number };
    }
  | {
      type: "provider";
      windowIndex: number;
      provider: { name: string; state: string; durationMs?: number; error?: string };
    }
  | {
      type: "window_complete";
      index: number;
      total: number;
      candidateCount?: number;
    }
  | { type: "cancelled"; lastCompletedIndex: number }
  | { type: "complete"; windowCount: number; highlightCount: number };

export interface LongformProgressView {
  windowIndex: number | null;
  windowTotal: number | null;
  provider: string | null;
  providerState: string | null;
  stage: string;
  checkpointLabel: string | null;
  admissionDenied: boolean;
  admissionMessage: string | null;
  cancelled: boolean;
  complete: boolean;
  elapsedLabel: string | null;
}

export function emptyLongformProgressView(): LongformProgressView {
  return {
    windowIndex: null,
    windowTotal: null,
    provider: null,
    providerState: null,
    stage: "Idle",
    checkpointLabel: null,
    admissionDenied: false,
    admissionMessage: null,
    cancelled: false,
    complete: false,
    elapsedLabel: null,
  };
}

/** Parse sidecar stderr line: `progress longform {...}` */
export function parseLongformProgressLine(line: string): LongformProgressEvent | null {
  const trimmed = line.trim();
  const payload = trimmed.startsWith("progress longform ")
    ? trimmed.slice("progress longform ".length)
    : trimmed.startsWith("longform ")
      ? trimmed.slice("longform ".length)
      : null;
  if (!payload) return null;
  try {
    const parsed = JSON.parse(payload) as LongformProgressEvent;
    if (!parsed || typeof parsed !== "object" || typeof (parsed as { type?: unknown }).type !== "string") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function applyLongformProgressEvent(
  current: LongformProgressView,
  event: LongformProgressEvent,
  startedAtMs: number | null,
  nowMs: number = Date.now(),
): LongformProgressView {
  const elapsedLabel =
    startedAtMs != null && nowMs >= startedAtMs
      ? formatLongformElapsed(nowMs - startedAtMs)
      : current.elapsedLabel;
  switch (event.type) {
    case "admission": {
      const denied = event.decision.pauseIntensive || event.decision.emergencyStop;
      return {
        ...current,
        elapsedLabel,
        admissionDenied: denied,
        admissionMessage: denied
          ? formatGuardAdmissionDenial(event.decision)
          : `Guard admitted long-form analysis (${event.decision.level}).`,
        stage: denied ? "Guard refused long-form analysis" : "Long-form analysis admitted",
      };
    }
    case "resumed":
      return {
        ...current,
        elapsedLabel,
        cancelled: false,
        complete: false,
        windowIndex: event.lastCompletedIndex + 1,
        checkpointLabel: `Resumed after window ${event.lastCompletedIndex + 1}`,
        stage: `Resuming — ${event.remaining} window${event.remaining === 1 ? "" : "s"} left`,
      };
    case "window_start":
      return {
        ...current,
        elapsedLabel,
        cancelled: false,
        complete: false,
        windowIndex: event.index + 1,
        windowTotal: event.total,
        stage: `Analyzing window ${event.index + 1} of ${event.total}`,
        checkpointLabel: `Window ${event.index + 1}/${event.total}`,
      };
    case "provider":
      return {
        ...current,
        elapsedLabel,
        provider: event.provider.name,
        providerState: event.provider.state,
        windowIndex: event.windowIndex + 1,
        stage: `Provider ${event.provider.name}: ${event.provider.state}`,
      };
    case "window_complete":
      return {
        ...current,
        elapsedLabel,
        windowIndex: event.index + 1,
        windowTotal: event.total,
        checkpointLabel: `Checkpoint window ${event.index + 1}/${event.total}`,
        stage: `Window ${event.index + 1} of ${event.total} complete`,
      };
    case "cancelled":
      return {
        ...current,
        elapsedLabel,
        cancelled: true,
        complete: false,
        checkpointLabel: `Paused at window ${event.lastCompletedIndex + 1}`,
        stage: "Long-form analysis cancelled — resume from checkpoint",
      };
    case "complete":
      return {
        ...current,
        elapsedLabel,
        cancelled: false,
        complete: true,
        windowIndex: event.windowCount,
        windowTotal: event.windowCount,
        checkpointLabel: "Complete",
        stage: `Long-form complete — ${event.highlightCount} highlight${event.highlightCount === 1 ? "" : "s"}`,
      };
    default:
      return { ...current, elapsedLabel };
  }
}

export function formatGuardAdmissionDenial(decision: {
  level: string;
  reasons: string[];
  emergencyStop: boolean;
}): string {
  const reasons = decision.reasons.filter(Boolean).join(", ") || "policy";
  if (decision.emergencyStop) {
    return `Tippy Guard emergency stop blocked long-form analysis (${decision.level}: ${reasons}). Intensive work stays paused until you resume safely.`;
  }
  return `Tippy Guard refused long-form analysis (${decision.level}: ${reasons}). Thresholds are unchanged — free resources, then resume from the project.`;
}

/** Map backend/sidecar guard_refused errors to a clear creator-facing state. */
export function formatFindAiGuardRefusal(errorMessage: string): string | null {
  const text = errorMessage.trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  if (lower.includes("guard_admission_denied") || lower.includes("guard refused long-form")) {
    return text;
  }
  if (lower.includes("guard_refused:") || lower.includes("guard refused")) {
    const detail = text.replace(/^.*guard_refused:/i, "").trim() || text;
    return `Tippy Guard blocked Find AI (${detail}). Intensive analysis did not start.`;
  }
  if (lower.includes("pauseintensive") || lower.includes("intensive")) {
    if (lower.includes("guard") || lower.includes("admission")) {
      return `Tippy Guard blocked Find AI. ${text}`;
    }
  }
  return null;
}

export function formatLongformElapsed(elapsedMs: number): string {
  const totalSec = Math.max(0, Math.floor(elapsedMs / 1000));
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  if (minutes <= 0) return `${seconds}s`;
  return `${minutes}m ${seconds.toString().padStart(2, "0")}s`;
}

export function formatLongformProgressLabel(view: LongformProgressView): string {
  if (view.admissionDenied && view.admissionMessage) return view.admissionMessage;
  const parts: string[] = [view.stage];
  if (view.windowIndex != null && view.windowTotal != null) {
    parts.push(`Window ${view.windowIndex}/${view.windowTotal}`);
  }
  if (view.provider) {
    parts.push(`${view.provider}${view.providerState ? ` (${view.providerState})` : ""}`);
  }
  if (view.elapsedLabel) parts.push(`Elapsed ${view.elapsedLabel}`);
  return parts.join(" · ");
}
