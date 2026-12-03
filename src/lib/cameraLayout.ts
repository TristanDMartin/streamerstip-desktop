export const SAMPLE_WIDTH = 160;
export const SAMPLE_HEIGHT = 90;
const PER_EDGE = 12;

export function cameraBorderSignature(frames: number[][], crop: string): number[] | null {
  const box = crop.split(",").map(value => Number(value) / 100);
  if (box.length !== 4 || box.some(n => !Number.isFinite(n)) || frames.length < 3 ||
    frames.some(frame => frame.length !== SAMPLE_WIDTH * SAMPLE_HEIGHT)) return null;
  const [x, y, w, h] = box;
  if (x < 0 || y < 0 || w < 0.05 || h < 0.05 || x + w > 1 || y + h > 1) return null;
  const left = Math.round(x * SAMPLE_WIDTH), right = Math.round((x + w) * SAMPLE_WIDTH);
  const top = Math.round(y * SAMPLE_HEIGHT), bottom = Math.round((y + h) * SAMPLE_HEIGHT);
  const points = Array.from({ length: PER_EDGE }, (_, i) => (i + 1) / (PER_EDGE + 1));
  const signature = [0, 1, 2, 3].flatMap(edge => points.map(t => {
    const cx = edge < 2 ? (edge === 0 ? left : right) : Math.round(left + t * (right - left));
    const cy = edge >= 2 ? (edge === 2 ? top : bottom) : Math.round(top + t * (bottom - top));
    const dx = edge < 2 ? (edge === 0 ? 1 : -1) : 0;
    const dy = edge >= 2 ? (edge === 2 ? 1 : -1) : 0;
    if (cx < 2 || cy < 2 || cx > SAMPLE_WIDTH - 3 || cy > SAMPLE_HEIGHT - 3) return 0;
    const deltas = frames.map(f => f[(cy + dy * 2) * SAMPLE_WIDTH + cx + dx * 2] -
      f[(cy - dy * 2) * SAMPLE_WIDTH + cx - dx * 2]);
    return deltas.every(value => value >= 16) ? 1 : deltas.every(value => value <= -16) ? -1 : 0;
  }));
  const supportedEdges = [0, 1, 2, 3].filter(edge =>
    signature.slice(edge * PER_EDGE, (edge + 1) * PER_EDGE).filter(Boolean).length >= PER_EDGE / 2);
  return supportedEdges.length >= 2 && signature.filter(Boolean).length >= 16 ? signature : null;
}

export function matchesCameraBorder(reference: number[], candidate: number[] | null): boolean {
  if (!candidate || reference.length !== 4 * PER_EDGE || candidate.length !== reference.length) return false;
  const evidence = reference.filter(Boolean).length;
  return evidence >= 16 && reference.filter((value, i) => value !== 0 && value === candidate[i]).length >= evidence * 0.85;
}

/** Suggest a stable corner inset. A border alone cannot identify a creator camera. */
export function suggestCameraInset(frames: number[][]): string | null {
  if (frames.length < 3 || frames.some(frame => frame.length !== SAMPLE_WIDTH * SAMPLE_HEIGHT)) return null;
  const candidates: Array<{ crop: string; score: number; x: number; y: number }> = [];
  for (const right of [false, true]) {
    for (const bottom of [false, true]) {
      for (let dx = 0; dx <= 20; dx += 4) {
        for (let dy = 0; dy <= 12; dy += 3) {
          for (let w = 20; w <= 56; w += 4) {
            for (let h = 12; h <= 36; h += 3) {
              const x = right ? SAMPLE_WIDTH - dx - w : dx;
              const y = bottom ? SAMPLE_HEIGHT - dy - h : dy;
              const crop = [x / SAMPLE_WIDTH, y / SAMPLE_HEIGHT, w / SAMPLE_WIDTH, h / SAMPLE_HEIGHT]
                .map(value => (100 * value).toFixed(4)).join(",");
              const signature = cameraBorderSignature(frames, crop);
              if (!signature) continue;
              const changes = [0.25, 0.5, 0.75].flatMap(px => [0.25, 0.5, 0.75].map(py => {
                const index = Math.round(y + py * h) * SAMPLE_WIDTH + Math.round(x + px * w);
                const levels = frames.map(frame => frame[index]);
                return Math.max(...levels) - Math.min(...levels);
              })).filter(delta => delta >= 12).length;
              if (changes >= 4) candidates.push({ crop, score: signature.filter(Boolean).length, x: x + w / 2, y: y + h / 2 });
            }
          }
        }
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  if (!best || candidates.some(candidate => candidate.score >= best.score - 3 &&
    Math.hypot(candidate.x - best.x, candidate.y - best.y) > 18)) return null;
  return best.crop;
}
