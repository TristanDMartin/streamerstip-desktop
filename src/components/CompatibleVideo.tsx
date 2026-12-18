import { forwardRef, useEffect, useRef, useState, type VideoHTMLAttributes } from "react";
import { preparePlayback } from "../api";
import { releaseMediaElement } from "../lib/mediaLifecycle";
import {
  needsLoopbackPlaybackPrep,
  videoPlaybackSrc,
} from "../lib/mediaPlaybackUrl";
import { playbackTrace, snapshotVideoElement } from "../lib/playbackTrace";

interface Props extends VideoHTMLAttributes<HTMLVideoElement> {
  sourcePath: string;
  previewOrigin?: string;
  dataDir?: string;
  deferRepair?: boolean;
  onPlaybackVerified?: (verified: boolean) => void;
}

export const CompatibleVideo = forwardRef<HTMLVideoElement, Props>(function CompatibleVideo({
  sourcePath,
  previewOrigin = "",
  dataDir = "",
  deferRepair = false,
  onPlaybackVerified,
  src,
  onLoadedMetadata,
  onLoadedData,
  onPlay,
  onError,
  ...properties
}, ref) {
  const [copy, setCopy] = useState<string>();
  const [state, setState] = useState<"ready" | "needs-copy" | "working" | "failed">("ready");
  const active = useRef(false);
  const generation = useRef(0);
  const videoNode = useRef<HTMLVideoElement | null>(null);
  const onPlaybackVerifiedRef = useRef(onPlaybackVerified);
  onPlaybackVerifiedRef.current = onPlaybackVerified;

  useEffect(() => {
    // React clears callback refs before passive cleanup. Retain this mount's node.
    const mounted = videoNode.current;
    generation.current += 1;
    setCopy(undefined);
    setState("ready");
    active.current = false;
    onPlaybackVerifiedRef.current?.(false);
    return () => {
      generation.current += 1;
      releaseMediaElement(mounted);
    };
  }, [sourcePath]);

  useEffect(() => {
    const video = videoNode.current;
    const uri = copy ?? src;
    if (!video || !uri) return;
    // Restore the declarative URL after StrictMode effect replay or a source change.
    if (video.getAttribute("src") !== uri) video.setAttribute("src", uri);
    video.load();
  }, [copy, src]);

  useEffect(() => {
    if (deferRepair || copy) return;
    if (!needsLoopbackPlaybackPrep(previewOrigin, dataDir, sourcePath)) return;
    void repair();
  }, [previewOrigin, dataDir, sourcePath, deferRepair, copy]);

  function reportVerification(video: HTMLVideoElement, event: string) {
    const verified = video.videoWidth > 0 && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
    playbackTrace(event, snapshotVideoElement(video));
    onPlaybackVerifiedRef.current?.(verified);
  }

  async function repair() {
    if (active.current) return;
    active.current = true;
    const token = ++generation.current;
    setState("working");
    try {
      const ready = await preparePlayback(sourcePath);
      if (token === generation.current) {
        setCopy(videoPlaybackSrc(previewOrigin, ready));
        setState("ready");
      }
    } catch {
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
          if (event.currentTarget.videoWidth) {
            setState("ready");
            reportVerification(event.currentTarget, "loadedmetadata");
          }
          onLoadedMetadata?.(event);
        }}
        onLoadedData={event => {
          if (!event.currentTarget.videoWidth) {
            unavailable(event.currentTarget);
            onPlaybackVerifiedRef.current?.(false);
            return;
          }
          setState("ready");
          reportVerification(event.currentTarget, "loadeddata");
          onLoadedData?.(event);
        }}
        onPlay={event => {
          if (event.currentTarget.readyState >= 1 && !event.currentTarget.videoWidth) {
            event.currentTarget.pause();
            onPlaybackVerifiedRef.current?.(false);
            if (!copy && !deferRepair) void repair();
            return;
          }
          reportVerification(event.currentTarget, "play");
          onPlay?.(event);
        }}
        onError={event => {
          unavailable(event.currentTarget);
          onPlaybackVerifiedRef.current?.(false);
          playbackTrace("error", snapshotVideoElement(event.currentTarget));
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
