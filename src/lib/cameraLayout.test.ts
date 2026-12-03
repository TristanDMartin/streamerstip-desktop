import { expect, it } from "vitest";
import { cameraBorderSignature, matchesCameraBorder, suggestCameraInset, SAMPLE_HEIGHT, SAMPLE_WIDTH } from "./cameraLayout";

const crop = "65,10,25,20";
function scene(offset: number, fill: number): number[] {
  return Array.from({length: SAMPLE_WIDTH * SAMPLE_HEIGHT}, (_, i) => {
    const x = i % SAMPLE_WIDTH;
    const y = Math.floor(i / SAMPLE_WIDTH);
    return x >= 104 + offset && x < 144 + offset && y >= 9 && y < 27 ? fill : 20;
  });
}

it("matches a stable calibrated border with changing content inside it", () => {
  const reference = cameraBorderSignature([scene(0, 90), scene(0, 105), scene(0, 120)], crop);
  expect(reference).not.toBeNull();
  expect(matchesCameraBorder(reference!, cameraBorderSignature([scene(0, 77), scene(0, 99), scene(0, 115)], crop))).toBe(true);
});

it("rejects same-resolution relocation, an intermittent region, and missing evidence", () => {
  const reference = cameraBorderSignature([scene(0, 90), scene(0, 100), scene(0, 110)], crop)!;
  expect(matchesCameraBorder(reference, cameraBorderSignature([scene(-14, 90), scene(-14, 100), scene(-14, 110)], crop))).toBe(false);
  expect(matchesCameraBorder(reference, cameraBorderSignature([scene(0, 90), scene(-14, 100), scene(-24, 110)], crop))).toBe(false);
  expect(cameraBorderSignature([scene(0, 30), scene(0, 30), scene(0, 30)], crop)).toBeNull();
});


it("suggests a stable moving-content corner inset while leaving changing locations unassigned", () => {
  const samples = [scene(0, 80), scene(0, 105), scene(0, 130)];
  const suggestion = suggestCameraInset(samples);
  expect(suggestion).not.toBeNull();
  expect(cameraBorderSignature(samples, suggestion!)).not.toBeNull();
  expect(suggestCameraInset([scene(0, 80), scene(-18, 105), scene(-42, 130)])).toBeNull();
  expect(suggestCameraInset([scene(0, 80), scene(0, 80), scene(0, 80)])).toBeNull();
});
