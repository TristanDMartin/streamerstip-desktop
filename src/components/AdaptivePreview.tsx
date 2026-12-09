import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { clampPreviewHeight, createResizeLoopGuard } from "../lib/layoutStability";
import { boundPreviewDimension } from "../lib/mediaLifecycle";

type ViewMode = "fit" | "fill" | "actual";

export function AdaptivePreview({ label, children, mediaKey, embedded = false }: {
  label: string;
  children: ReactNode;
  mediaKey: string;
  /** Hide Fit/Fill toolbar and fill the parent frame (studio dual-preview). */
  embedded?: boolean;
}) {
  const storageKey = "studio-preview-" + label;
  const [height, setHeight] = useState(() => clampPreviewHeight(Number(localStorage.getItem(storageKey)) || 340));
  const [mode, setMode] = useState<ViewMode>("fit");
  const [safe, setSafe] = useState(false);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const [fullscreenError, setFullscreenError] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const lastMeta = useRef({ width: 0, height: 0 });
  useEffect(() => { localStorage.setItem(storageKey, String(height)); }, [height, storageKey]);
  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const guard = createResizeLoopGuard({ minDeltaPx: 2, maxEventsPerSecond: 12 });
    return guard.observe(node, () => {
      // Observe only to absorb ResizeObserver traffic; preview size is user-driven.
    });
  }, []);
  const boundedWidth = boundPreviewDimension(dimensions.width || 0, 1920);
  const boundedHeight = boundPreviewDimension(dimensions.height || 0, 1080);
  const style = {
    "--preview-height": height + "px",
    "--preview-ratio": boundedWidth && boundedHeight ? boundedWidth / boundedHeight : 16 / 9,
    "--native-width": boundedWidth ? Math.min(boundedWidth, 1280) + "px" : "100%",
    "--native-height": boundedHeight ? Math.min(boundedHeight, 720) + "px" : "100%",
  } as CSSProperties;

  // Numeric ratio only — CSS `calc(100cqw / var(--preview-ratio))` treats "16/9" as
  // (100cqw/16)/9 and collapses the horizontal studio pane to ~6px (ED-002 visual).
  const viewportStyle = embedded
    ? ({ width: "100%", height: "100%", "--preview-height": "100%", "--preview-ratio": 16 / 9 } as CSSProperties)
    : style;

  return (
    <section className={embedded ? "adaptive-preview embedded" : "adaptive-preview"} aria-label={label}>
      {embedded ? null : (
        <div className="editor-tools preview-toolbar">
          <strong>{label}</strong>
          <label>View
            <select aria-label={label + " viewing mode"} value={mode} onChange={event => setMode(event.currentTarget.value as ViewMode)}>
              <option value="fit">Fit</option><option value="fill">Fill</option><option value="actual">Actual size</option>
            </select>
          </label>
          <label>Preview height
            <input aria-label={label + " height"} type="range" min={180} max={680} value={height}
              onChange={event => setHeight(clampPreviewHeight(event.currentTarget.valueAsNumber))} />
          </label>
          <label><input type="checkbox" checked={safe} onChange={event => setSafe(event.currentTarget.checked)} /> Safe zones</label>
          <button type="button" className="ghost" onClick={() => {
            const action = document.fullscreenElement ? document.exitFullscreen() : viewport.current?.requestFullscreen();
            if (action) void action.catch(() => setFullscreenError(true));
          }}>Fullscreen</button>
          {fullscreenError && <span role="status">Fullscreen is unavailable.</span>}
        </div>
      )}
      <div ref={viewport} className={"adaptive-preview-viewport " + (embedded ? "fit" : mode)} style={viewportStyle}
        onLoadedMetadataCapture={event => {
          if (event.target instanceof HTMLVideoElement) {
            const width = boundPreviewDimension(event.target.videoWidth || 0, 1920);
            const heightBound = boundPreviewDimension(event.target.videoHeight || 0, 1080);
            if (width === lastMeta.current.width && heightBound === lastMeta.current.height) {
              return;
            }
            lastMeta.current = { width, height: heightBound };
            setDimensions({ width, height: heightBound });
          }
        }}>
        <div className="adaptive-preview-frame" key={mediaKey}>
          {children}
          {!embedded && safe ? <div className="preview-safe-zones" aria-hidden="true" /> : null}
        </div>
      </div>
    </section>
  );
}
