import { describe, expect, it } from "vitest";

import {
  audioSignatureFromWaveform,
  perceptualHash,
  rangeSampleTimesMs,
} from "./highlightFrameEvidence";

function solidFrame(
  width: number,
  height: number,
  rgb: [number, number, number],
): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = rgb[0];
    pixels[i + 1] = rgb[1];
    pixels[i + 2] = rgb[2];
    pixels[i + 3] = 255;
  }
  return pixels;
}

function splitFrame(width: number, height: number): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const light = x > width / 2;
      pixels[index] = light ? 240 : 12;
      pixels[index + 1] = light ? 240 : 12;
      pixels[index + 2] = light ? 240 : 18;
      pixels[index + 3] = 255;
    }
  }
  return pixels;
}

describe("highlight frame evidence", () => {
  it("samples identity frames densely inside an unseen candidate range", () => {
    const times = rangeSampleTimesMs(52_400, 62_400);
    expect(times.length).toBeGreaterThan(5);
    expect(times[0]).toBeGreaterThan(52_400);
    expect(times[times.length - 1]).toBeLessThan(62_400);
    expect(times).toEqual([...times].sort((left, right) => left - right));
  });

  it("gives matching hashes to similar frames and different hashes to different frames", () => {
    const dark = perceptualHash(solidFrame(16, 16, [18, 20, 22]), 16, 16);
    const split = perceptualHash(splitFrame(16, 16), 16, 16);
    expect(dark).toHaveLength(16);
    expect(split).toHaveLength(16);
    expect(dark).not.toBe(split);
    expect(perceptualHash(solidFrame(16, 16, [18, 20, 22]), 16, 16)).toBe(dark);
  });

  it("builds an audio signature from the candidate waveform window", () => {
    const waveform = Array.from({ length: 1800 }, (_, index) =>
      index >= 164 && index < 174 ? 0.8 : 0.01,
    );
    const inside = audioSignatureFromWaveform(waveform, 1_800_000, 164000, 174000);
    const later = audioSignatureFromWaveform(waveform, 1_800_000, 164000, 174000);
    const silent = audioSignatureFromWaveform(waveform, 1_800_000, 200000, 210000);
    expect(inside).toBe(later);
    expect(inside).toBeTruthy();
    expect(silent).toBeNull();
  });
});
