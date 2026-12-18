import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { CompatibleVideo } from "./CompatibleVideo";
import { formatDuration } from "../lib/format";

export interface ClipRange {
  startSec: number;
  endSec: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Source-backed preview that shows clip-relative progress, not full source duration. */
export const ClipRangeVideo = forwardRef<HTMLVideoElement, {
  sourcePath: string;
  src: string;
  range: ClipRange;
  className?: string;
  style?: React.CSSProperties;
  poster?: string;
  muted?: boolean;
  deferRepair?: boolean;
  startPlaying?: boolean;
  initialSeek?: number;
  "aria-label"?: string;
  width?: number;
  height?: number;
}>(function ClipRangeVideo({
  sourcePath, src, range, className, style, poster, muted = true, deferRepair, startPlaying, initialSeek, width, height, ...rest
}, ref) {
  const videoRef = useRef<HTMLVideoElement>(null);
  useImperativeHandle(ref, () => videoRef.current as HTMLVideoElement);
  const [clipCurrent, setClipCurrent] = useState(0);
  const [playing, setPlaying] = useState(false);
  const clipDuration = Math.max(0.1, range.endSec - range.startSec);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration)) return;
    video.pause();
    video.currentTime = clamp(range.startSec, 0, video.duration || range.startSec);
    setClipCurrent(0);
  }, [range.startSec, range.endSec, src]);

  const seekClip = (clipSec: number) => {
    const video = videoRef.current;
    if (!video) return;
    const next = clamp(clipSec, 0, clipDuration);
    video.currentTime = range.startSec + next;
    setClipCurrent(next);
  };

  return (
    <div className="clip-range-video" onClick={(event) => event.stopPropagation()}>
      <CompatibleVideo
        ref={videoRef}
        sourcePath={sourcePath}
        deferRepair={deferRepair}
        className={className}
        style={style}
        src={src}
        poster={poster}
        muted={muted}
        autoPlay={startPlaying}
        playsInline
        preload="metadata"
        width={width}
        height={height}
        aria-label={rest["aria-label"]}
        onLoadedMetadata={(event) => {
          event.currentTarget.currentTime = clamp(initialSeek ?? range.startSec, range.startSec, range.endSec);
          setClipCurrent(0);
        }}
        onPlay={(event) => {
          const video = event.currentTarget;
          if (video.currentTime < range.startSec || video.currentTime >= range.endSec) {
            video.currentTime = range.startSec;
            setClipCurrent(0);
          }
          setPlaying(true);
        }}
        onPause={() => setPlaying(false)}
        onSeeking={(event) => {
          const video = event.currentTarget;
          if (video.currentTime < range.startSec) video.currentTime = range.startSec;
          else if (video.currentTime > range.endSec) video.currentTime = range.endSec;
        }}
        onTimeUpdate={(event) => {
          const video = event.currentTarget;
          if (video.currentTime >= range.endSec) {
            video.pause();
            video.currentTime = range.endSec;
            setClipCurrent(clipDuration);
            setPlaying(false);
            return;
          }
          setClipCurrent(clamp(video.currentTime - range.startSec, 0, clipDuration));
        }}
      />
      <div className="clip-range-controls" role="group" aria-label="Clip playback">
        <button type="button" className="ghost" onClick={() => {
          const video = videoRef.current;
          if (!video) return;
          if (video.paused) {
            if (video.currentTime < range.startSec || video.currentTime >= range.endSec - 0.05) {
              video.currentTime = range.startSec;
              setClipCurrent(0);
            }
            void video.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
          } else {
            video.pause();
            setPlaying(false);
          }
        }}>{playing ? "Pause" : "Play"}</button>
        <input
          aria-label="Clip progress"
          type="range"
          min={0}
          max={clipDuration}
          step={0.05}
          value={clipCurrent}
          onChange={(event) => seekClip(event.currentTarget.valueAsNumber)}
        />
        <span data-testid="clip-range-clock">
          {formatDuration(clipCurrent * 1000)} / {formatDuration(clipDuration * 1000)}
        </span>
      </div>
    </div>
  );
});
