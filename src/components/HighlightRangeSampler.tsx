import { useEffect, useRef } from "react";

import { perceptualHash } from "../lib/highlightFrameEvidence";

const SAMPLE_WIDTH = 96;
const SAMPLE_HEIGHT = 54;

export function HighlightRangeSampler({
  src,
  seekSecs,
  onReady,
  onFailed,
}: {
  src: string;
  seekSecs: number[];
  onReady: (frameHashes: string[]) => void;
  onFailed: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const candidates = seekSecs.filter((value) => Number.isFinite(value));

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src || !candidates.length) {
      onFailed();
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
      const duration = Number.isFinite(video.duration)
        ? video.duration
        : candidates[index]!;
      const target = candidates[index] ?? 0;
      video.currentTime = Math.max(
        0,
        Math.min(target, Math.max(0, duration - 0.05)),
      );
    };
    const finish = () => {
      if (hashes.length) {
        onReady(hashes);
        return;
      }
      onFailed();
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
        onFailed();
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
  }, [candidates.join(","), onFailed, onReady, src]);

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
