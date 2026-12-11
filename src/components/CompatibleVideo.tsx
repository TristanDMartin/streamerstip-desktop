import { convertFileSrc } from "@tauri-apps/api/core";
import { forwardRef, useEffect, useRef, useState, type VideoHTMLAttributes } from "react";
import { preparePlayback } from "../api";
import { releaseMediaElement } from "../lib/mediaLifecycle";
import { bindPlaybackDiagnostics, recordPlaybackDiag } from "../lib/playbackDiagnostics";

interface Props extends VideoHTMLAttributes<HTMLVideoElement> {
  sourcePath: string;
  deferRepair?: boolean;
}

export const CompatibleVideo = forwardRef<HTMLVideoElement, Props>(function CompatibleVideo({
  sourcePath, deferRepair = false, src, onLoadedMetadata, onPlay, onError, ...properties
}, ref) {
  const [copy, setCopy] = useState<string>();
  const [state, setState] = useState<"ready" | "needs-copy" | "working" | "failed">("ready");
  const active = useRef(false);
  const generation = useRef(0);
  const videoNode = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    generation.current += 1;
    setCopy(undefined);
    setState("ready");
    active.current = false;
    return () => {
      generation.current += 1;
      releaseMediaElement(videoNode.current);
    };
  }, [sourcePath, src]);

  useEffect(() => {
    const node = videoNode.current;
    if (!node) return undefined;
    return bindPlaybackDiagnostics(node, sourcePath);
  }, [sourcePath, src, copy]);

  async function repair() {
    if (active.current) return;
    active.current = true;
    const token = ++generation.current;
    setState("working");
    try {
      const ready = await preparePlayback(sourcePath);
      if (token === generation.current) setCopy(convertFileSrc(ready));
    } catch (error) {
      recordPlaybackDiag("prepare_playback_failed", sourcePath, videoNode.current, {
        error: error instanceof Error ? error.message : String(error),
      });
      if (token === generation.current) setState("failed");
    } finally {
      active.current = false;
    }
  }

  function unavailable(video: HTMLVideoElement) {
    video.pause();
    if (copy) { setState("failed"); return; }
    if (deferRepair) setState("needs-copy");
    else void repair();
  }

  return (
    <>
      <video {...properties} ref={(node) => {
        videoNode.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      }} src={copy ?? src}
        onLoadedMetadata={event => {
          if (!event.currentTarget.videoWidth) {
            unavailable(event.currentTarget);
            return;
          }
          setState("ready");
          onLoadedMetadata?.(event);
        }}
        onPlay={event => {
          if (event.currentTarget.readyState >= 1 && !event.currentTarget.videoWidth) {
            event.currentTarget.pause();
            if (!copy) void repair();
            return;
          }
          onPlay?.(event);
        }}
        onError={event => {
          unavailable(event.currentTarget);
          onError?.(event);
        }} />
      {state !== "ready" && <div className="playback-notice" role="status" onClick={event => event.stopPropagation()}>
        {state === "needs-copy" && <>
          <span>Prepare a compatible video to play this recording.</span>
          <button type="button" className="ghost" onClick={() => void repair()}>Prepare playback</button>
        </>}
        {state === "working" && <span>Preparing compatible playback…</span>}
        {state === "failed" && <>
          <span>Studio couldn’t play this video. Check the source file and FFmpeg’s H.264 encoder.</span>
          {!copy && <button type="button" className="ghost" onClick={() => void repair()}>Retry playback</button>}
        </>}
      </div>}
    </>
  );
});
