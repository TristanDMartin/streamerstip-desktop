/** Debounced layout helpers that prevent resize feedback loops. */

export interface SizeBox {
  width: number;
  height: number;
}

export interface ResizeLoopGuardOptions {
  /** Ignore changes smaller than this many CSS pixels. */
  minDeltaPx?: number;
  /** Cap delivered callbacks per rolling second. */
  maxEventsPerSecond?: number;
  /** Coalesce deliveries onto animation frames. */
  useAnimationFrame?: boolean;
}

export interface ResizeLoopGuard {
  observe: (element: Element, onSize: (size: SizeBox) => void) => () => void;
  stats: () => { delivered: number; ignored: number };
}

export function createResizeLoopGuard(
  options: ResizeLoopGuardOptions = {},
): ResizeLoopGuard {
  const minDeltaPx = options.minDeltaPx ?? 1;
  const maxEventsPerSecond = options.maxEventsPerSecond ?? 20;
  const useAnimationFrame = options.useAnimationFrame ?? true;
  let delivered = 0;
  let ignored = 0;

  function observe(element: Element, onSize: (size: SizeBox) => void): () => void {
    let lastWidth = -1;
    let lastHeight = -1;
    let windowStart = 0;
    let windowCount = 0;
    let frame = 0;
    let scheduled = false;
    let pending: SizeBox | null = null;

    const deliver = (size: SizeBox) => {
      const now = Date.now();
      if (now - windowStart >= 1000) {
        windowStart = now;
        windowCount = 0;
      }
      if (windowCount >= maxEventsPerSecond) {
        ignored += 1;
        return;
      }
      windowCount += 1;
      delivered += 1;
      onSize(size);
    };

    const schedule = (size: SizeBox) => {
      if (!useAnimationFrame || typeof requestAnimationFrame !== "function") {
        deliver(size);
        return;
      }
      pending = size;
      if (scheduled) return;
      scheduled = true;
      frame = requestAnimationFrame(() => {
        scheduled = false;
        frame = 0;
        if (pending) {
          const next = pending;
          pending = null;
          deliver(next);
        }
      });
    };

    if (typeof ResizeObserver === "undefined") {
      return () => undefined;
    }

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const width = Math.round(entry.contentRect.width);
      const height = Math.round(entry.contentRect.height);
      if (lastWidth >= 0 && lastHeight >= 0) {
        if (
          Math.abs(width - lastWidth) < minDeltaPx &&
          Math.abs(height - lastHeight) < minDeltaPx
        ) {
          ignored += 1;
          return;
        }
      }
      lastWidth = width;
      lastHeight = height;
      schedule({ width, height });
    });

    observer.observe(element);
    return () => {
      if (frame && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(frame);
      }
      observer.disconnect();
    };
  }

  return {
    observe,
    stats: () => ({ delivered, ignored }),
  };
}

export function bindWindowResizeStability(options: {
  debounceMs?: number;
  onStableSize?: (size: SizeBox) => void;
  root?: HTMLElement;
} = {}): () => void {
  const debounceMs = options.debounceMs ?? 120;
  const root = options.root ?? (typeof document !== "undefined" ? document.documentElement : null);
  let timer = 0;
  let lastWidth = typeof window !== "undefined" ? window.innerWidth : 0;
  let lastHeight = typeof window !== "undefined" ? window.innerHeight : 0;

  const clearResizing = () => {
    root?.removeAttribute("data-resizing");
  };

  const onResize = () => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const unchanged =
      Math.abs(width - lastWidth) < 1 && Math.abs(height - lastHeight) < 1;
    lastWidth = width;
    lastHeight = height;
    root?.setAttribute("data-resizing", "1");
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      clearResizing();
      if (!unchanged) {
        options.onStableSize?.({ width, height });
      }
    }, debounceMs);
  };

  if (typeof window === "undefined") {
    return () => undefined;
  }
  window.addEventListener("resize", onResize, { passive: true });
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener("resize", onResize);
    clearResizing();
  };
}

export function clampPreviewHeight(value: number, min = 180, max = 680): number {
  if (!Number.isFinite(value)) return 340;
  return Math.max(min, Math.min(max, Math.round(value)));
}
