import { useCallback, useEffect, useMemo, useState } from "react";

import {
  momentsNeedingDeepEvidence,
  type HighlightIdentityEvidence,
} from "./highlightIdentity";
import {
  collectProjectRangeEvidence,
  rangeEvidenceKey,
  rangeSampleTimesMs,
  rangeSampleTimesSec,
  writeRangeEvidence,
} from "./highlightFrameEvidence";
import { resolveGalleryPlayback } from "./resultsGallery";
import { hasPersistedCanonicalHighlights } from "./canonicalHighlights";
import type { Project } from "../types";

export function pendingHighlightSampleRanges(
  project: Project,
  evidence: Record<string, HighlightIdentityEvidence>,
): Array<{
  mediaId: string;
  startMs: number;
  endMs: number;
  key: string;
}> {
  if (hasPersistedCanonicalHighlights(project)) {
    return [];
  }
  const uncertain = new Set(momentsNeedingDeepEvidence(project, evidence));
  return project.moments
    .filter((moment) => {
      const key = rangeEvidenceKey(moment.mediaId, moment.startMs, moment.endMs);
      const expected = rangeSampleTimesMs(moment.startMs, moment.endMs).length;
      if (
        (moment.identityEvidence?.frameHashes?.length ?? 0) >= expected ||
        (evidence[key]?.frameHashes?.length ?? 0) >= expected
      ) {
        return false;
      }
      const recommended = !/needs review/i.test(moment.category);
      return recommended || uncertain.has(moment.momentId);
    })
    .map((moment) => ({
      mediaId: moment.mediaId,
      startMs: moment.startMs,
      endMs: moment.endMs,
      key: rangeEvidenceKey(moment.mediaId, moment.startMs, moment.endMs),
    }))
    .sort((left, right) => {
      const leftMoment = project.moments.find(
        (moment) =>
          moment.mediaId === left.mediaId &&
          moment.startMs === left.startMs &&
          moment.endMs === left.endMs,
      );
      const rightMoment = project.moments.find(
        (moment) =>
          moment.mediaId === right.mediaId &&
          moment.startMs === right.startMs &&
          moment.endMs === right.endMs,
      );
      const rank = (category: string | undefined) =>
        category === "Recommended" ? 0 : 1;
      return rank(leftMoment?.category) - rank(rightMoment?.category);
    });
}

export function useHighlightRangeEvidence(
  project: Project | null | undefined,
  previewOrigin: string,
  dataDir: string,
  onRequestPreviewWindow?: (
    mediaId: string,
    startMs?: number,
    prefetch?: boolean,
  ) => Promise<void>,
): {
  evidence: Record<string, HighlightIdentityEvidence>;
  sample:
    | {
        src: string;
        seekSecs: number[];
        rangeStartSec: number;
        rangeEndSec: number;
        attempt: number;
        key: string;
      }
    | null;
  rememberHashes: (key: string, frameHashes: string[]) => void;
  skipSample: (key: string) => void;
} {
  const [revision, setRevision] = useState(0);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [failures, setFailures] = useState<Record<string, number>>({});
  const [windowRetry, setWindowRetry] = useState(0);
  const evidence = useMemo(() => {
    if (!project) {
      return {};
    }
    return collectProjectRangeEvidence(
      project.moments.map((moment) => ({
        mediaId: moment.mediaId,
        startMs: moment.startMs,
        endMs: moment.endMs,
      })),
    );
  }, [project, revision]);
  const pending = useMemo(() => {
    if (!project?.moments.length || hasPersistedCanonicalHighlights(project)) {
      return null;
    }
    return (
      pendingHighlightSampleRanges(project, evidence).find((range) => {
        if (skipped.includes(range.key)) {
          return false;
        }
        const expected = rangeSampleTimesMs(range.startMs, range.endMs).length;
        return (evidence[range.key]?.frameHashes?.length ?? 0) < expected;
      }) ?? null
    );
  }, [evidence, project, skipped]);
  useEffect(() => {
    setWindowRetry(0);
  }, [pending?.key]);
  const media =
    project?.media.find((item) => item.mediaId === pending?.mediaId) ??
    project?.media[0] ??
    null;
  const playback =
    media && pending
      ? resolveGalleryPlayback({
          media,
          startMs: pending.startMs,
          endMs: pending.endMs,
          previewOrigin,
          dataDir,
        })
      : null;

  const rememberHashes = useCallback((key: string, frameHashes: string[]) => {
    writeRangeEvidence(key, { frameHashes });
    setRevision((current) => current + 1);
  }, []);
  const skipSample = useCallback((key: string) => {
    setFailures((current) => {
      const next = (current[key] ?? 0) + 1;
      if (next >= 3) {
        setSkipped((skippedKeys) =>
          skippedKeys.includes(key) ? skippedKeys : [...skippedKeys, key],
        );
      }
      return { ...current, [key]: next };
    });
  }, []);

  useEffect(() => {
    if (
      !pending ||
      !media ||
      !onRequestPreviewWindow ||
      !playback?.needsPreviewWindow
    ) {
      return;
    }
    if (windowRetry >= 8) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void onRequestPreviewWindow(media.mediaId, pending.startMs, true)
        .catch(() => {
          skipSample(pending.key);
        })
        .finally(() => {
          if (!cancelled) {
            setWindowRetry((current) => current + 1);
          }
        });
    }, windowRetry === 0 ? 0 : 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    media,
    onRequestPreviewWindow,
    pending,
    playback?.needsPreviewWindow,
    skipSample,
    windowRetry,
  ]);

  const sample =
    pending && playback?.src && !playback.needsPreviewWindow
      ? {
          src: playback.src,
          seekSecs: rangeSampleTimesSec(
            playback.range.startSec,
            playback.range.endSec,
          ),
          rangeStartSec: playback.range.startSec,
          rangeEndSec: playback.range.endSec,
          attempt: failures[pending.key] ?? 0,
          key: pending.key,
        }
      : null;

  return { evidence, sample, rememberHashes, skipSample };
}
