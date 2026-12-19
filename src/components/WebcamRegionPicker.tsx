import { useRef, useState, type PointerEvent } from "react";

import { formatPercentRect } from "../lib/webcamGeometry";

export function WebcamRegionPicker({
  src,
  onSelect,
}: {
  src: string;
  onSelect: (crop: string) => void;
}) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const [draft, setDraft] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  function point(event: PointerEvent<HTMLDivElement>) {
    const box = boxRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0 || box.height <= 0) {
      return null;
    }
    return {
      x: Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)),
      y: Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)),
    };
  }

  return (
    <div
      ref={boxRef}
      className="webcam-region-picker"
      data-testid="webcam-region-picker"
      onPointerDown={(event) => {
        const next = point(event);
        if (!next) {
          return;
        }
        startRef.current = next;
        setDraft({ x: next.x, y: next.y, width: 0.01, height: 0.01 });
      }}
      onPointerMove={(event) => {
        if (!startRef.current) {
          return;
        }
        const next = point(event);
        if (!next) {
          return;
        }
        const x = Math.min(startRef.current.x, next.x);
        const y = Math.min(startRef.current.y, next.y);
        setDraft({
          x,
          y,
          width: Math.max(0.04, Math.abs(next.x - startRef.current.x)),
          height: Math.max(0.04, Math.abs(next.y - startRef.current.y)),
        });
      }}
      onPointerUp={() => {
        startRef.current = null;
        if (!draft) {
          return;
        }
        onSelect(formatPercentRect(draft));
      }}
    >
      <video
        src={src}
        muted
        playsInline
        autoPlay
        preload="auto"
        onLoadedMetadata={(event) => {
          const video = event.currentTarget;
          if (video.currentTime < 0.05 && Number.isFinite(video.duration)) {
            video.currentTime = Math.min(0.1, Math.max(0, video.duration / 4));
          }
        }}
      />
      {draft ? (
        <span
          className="webcam-region-draft"
          style={{
            left: `${draft.x * 100}%`,
            top: `${draft.y * 100}%`,
            width: `${draft.width * 100}%`,
            height: `${draft.height * 100}%`,
          }}
        />
      ) : null}
    </div>
  );
}
