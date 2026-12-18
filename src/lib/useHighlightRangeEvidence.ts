import { useCallback, useEffect, useMemo, useState } from "react";

import {
  momentsNeedingDeepEvidence,
  type HighlightIdentityEvidence,
} from "./highlightIdentity";
import {
  collectProjectRangeEvidence,
  rangeEvidenceKey,
  writeRangeEvidence,
} from "./highlightFrameEvidence";
import { gallerySeekCandidatesSec } from "./galleryThumbnails";
import { resolveGalleryPlayback } from "./resultsGallery";
import type { Project } from "../types";

function momentNeedsFrames(
  project: Project,
  evidence: Record<string, HighlightIdentityEvidence>,
): Array<{
  mediaId: string;
  startMs: number;
  endMs: number;
  key: string;
}> {
  const uncertain = new Set(momentsNeedingDeepEvidence(project, evidence));
  return project.moments
    .filter(
      (moment) =>
        uncertain.has(moment.momentId) &&
        !moment.identityEvidence?.frameHashes?.length,
    )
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
        key: string;
      }
    | null;
  rememberHashes: (key: string, frameHashes: string[]) => void;
  skipSample: (key: string) => void;
} {
  const [revision, setRevision] = useState(0);
  const [skipped, setSkipped] = useState<string[]>([]);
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
    if (!project?.moments.length) {
      return null;
    }
    return (
      momentNeedsFrames(project, evidence).find((range) => {
        if (skipped.includes(range.key)) {
          return false;
        }
        return !evidence[range.key]?.frameHashes?.length;
      }) ?? null
    );
  }, [evidence, project, skipped]);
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

  useEffect(() => {
    if (
      !pending ||
      !media ||
      !onRequestPreviewWindow ||
      !playback?.needsPreviewWindow
    ) {
      return;
    }
    void onRequestPreviewWindow(media.mediaId, pending.startMs, true).catch(
      () => {
        setSkipped((current) =>
          current.includes(pending.key) ? current : [...current, pending.key],
        );
      },
    );
  }, [media, onRequestPreviewWindow, pending, playback?.needsPreviewWindow]);

  const rememberHashes = useCallback((key: string, frameHashes: string[]) => {
    writeRangeEvidence(key, { frameHashes });
    setRevision((current) => current + 1);
  }, []);
  const skipSample = useCallback((key: string) => {
    setSkipped((current) =>
      current.includes(key) ? current : [...current, key],
    );
  }, []);

  const sample =
    pending && playback?.src && !playback.needsPreviewWindow
      ? {
          src: playback.src,
          seekSecs: gallerySeekCandidatesSec(
            playback.range.startSec,
            playback.range.endSec,
          ),
          key: pending.key,
        }
      : null;

  return { evidence, sample, rememberHashes, skipSample };
}
