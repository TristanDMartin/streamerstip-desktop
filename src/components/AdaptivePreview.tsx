import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

type ViewMode = "fit" | "fill" | "actual";

export function AdaptivePreview({ label, children, mediaKey }: {
  label: string;
  children: ReactNode;
  mediaKey: string;
}) {
  const storageKey = "studio-preview-" + label;
  const [height, setHeight] = useState(() => Math.max(180, Math.min(680, Number(localStorage.getItem(storageKey)) || 340)));
  const [mode, setMode] = useState<ViewMode>("fit");
  const [safe, setSafe] = useState(false);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const [fullscreenError, setFullscreenError] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => { localStorage.setItem(storageKey, String(height)); }, [height]);
  const style = {
    "--preview-height": height + "px",
    "--preview-ratio": dimensions.width && dimensions.height ? dimensions.width / dimensions.height : 16 / 9,
    "--native-width": dimensions.width ? dimensions.width + "px" : "100%",
    "--native-height": dimensions.height ? dimensions.height + "px" : "100%",
  } as CSSProperties;

  return (
    <section className="adaptive-preview" aria-label={label}>
      <div className="editor-tools preview-toolbar">
        <strong>{label}</strong>
        <label>View
          <select aria-label={label + " viewing mode"} value={mode} onChange={event => setMode(event.currentTarget.value as ViewMode)}>
            <option value="fit">Fit</option><option value="fill">Fill</option><option value="actual">Actual size</option>
          </select>
        </label>
        <label>Preview height
          <input aria-label={label + " height"} type="range" min={180} max={680} value={height}
            onChange={event => setHeight(event.currentTarget.valueAsNumber)} />
        </label>
        <label><input type="checkbox" checked={safe} onChange={event => setSafe(event.currentTarget.checked)} /> Safe zones</label>
        <button type="button" className="ghost" onClick={() => {
          const action = document.fullscreenElement ? document.exitFullscreen() : viewport.current?.requestFullscreen();
          if (action) void action.catch(() => setFullscreenError(true));
        }}>Fullscreen</button>
        {fullscreenError && <span role="status">Fullscreen is unavailable.</span>}
      </div>
      <div ref={viewport} className={"adaptive-preview-viewport " + mode} style={style}
        onLoadedMetadataCapture={event => {
          if (event.target instanceof HTMLVideoElement) {
            setDimensions({ width: event.target.videoWidth, height: event.target.videoHeight });
          }
        }}>
        <div className="adaptive-preview-frame" key={mediaKey}>
          {children}
          {safe && <div className="preview-safe-zones" aria-hidden="true" />}
        </div>
      </div>
    </section>
  );
}
