import { useEffect, useRef } from "react";

import { gallerySeeksInsideRange } from "../lib/galleryThumbnails";
import { perceptualHash } from "../lib/highlightFrameEvidence";

const SAMPLE_WIDTH = 96;
const SAMPLE_HEIGHT = 54;

export function HighlightRangeSampler({
  src,
  seekSecs,
  rangeStartSec,
  rangeEndSec,
  onReady,
  onFailed,
}: {
  src: string;
  seekSecs: number[];
  rangeStartSec?: number;
  rangeEndSec?: number;
  onReady: (frameHashes: string[]) => void;
  onFailed: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const onReadyRef = useRef(onReady);
  const onFailedRef = useRef(onFailed);
  onReadyRef.current = onReady;
  onFailedRef.current = onFailed;
  const rawCandidates = seekSecs.filter((value) => Number.isFinite(value));
  const candidates =
    rangeStartSec != null && rangeEndSec != null
      ? gallerySeeksInsideRange(rawCandidates, rangeStartSec, rangeEndSec)
      : rawCandidates;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src || !candidates.length) {
      onFailedRef.current();
      return;
    }
    let cancelled = false;
    let index = 0;
    const hashes: string[] = [];
    const paint = (): string | null => {
      if (cancelled || video.videoWidth < 2) {
        return null;
      }
      const canvas = document.createElement("canvas");
      canvas.width = SAMPLE_WIDTH;
      canvas.height = SAMPLE_HEIGHT;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        return null;
      }
      ctx.drawImage(video, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
      try {
        const pixels = ctx.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT).data;
        return perceptualHash(pixels, SAMPLE_WIDTH, SAMPLE_HEIGHT);
      } catch {
        return null;
      }
    };
    const seekNext = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      const target = candidates[index] ?? 0;
      if (!duration || target < 0 || target > duration - 0.05) {
        onFailedRef.current();
        return;
      }
      video.currentTime = target;
    };
    const finish = () => {
      if (hashes.length) {
        onReadyRef.current(hashes);
        return;
      }
      onFailedRef.current();
    };
    const onSeeked = () => {
      const hash = paint();
      if (hash) {
        hashes.push(hash);
      }
      index += 1;
      if (index < candidates.length) {
        seekNext();
        return;
      }
      finish();
    };
    const onError = () => {
      if (!cancelled) {
        onFailedRef.current();
      }
    };
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("loadeddata", seekNext);
    video.addEventListener("error", onError);
    video.src = src;
    video.load();
    return () => {
      cancelled = true;
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("loadeddata", seekNext);
      video.removeEventListener("error", onError);
      video.removeAttribute("src");
    };
  }, [candidates.join(","), rangeEndSec, rangeStartSec, src]);

  return (
    <video
      ref={videoRef}
      className="gallery-still-capture"
      data-highlight-evidence="true"
      crossOrigin="anonymous"
      muted
      playsInline
      preload="auto"
      aria-hidden="true"
    />
  );
}
