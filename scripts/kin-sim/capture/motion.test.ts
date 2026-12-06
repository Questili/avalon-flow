import { expect, it } from "vite-plus/test";
import { diff, motionNumbers, scrollNumbers, thumbnail, type Input } from "./motion-analysis.ts";

const pose = { width: 390, height: 844 };
const raster = (rects: readonly (readonly [number, number, number, number])[] = []) => {
  const pixels = Buffer.alloc(thumbnail.width * thumbnail.height * 3);
  for (const [x, y, w, h] of rects)
    for (let row = y; row < y + h; row++)
      pixels.fill(255, (row * thumbnail.width + x) * 3, (row * thumbnail.width + x + w) * 3);
  return pixels;
};
const down: Input = {
  index: 0,
  action: "tap",
  type: "pointerdown",
  at: 100,
  label: "Open",
  box: [10, 10, 50, 70],
  probeMs: 2,
};
const up: Input = { ...down, type: "pointerup", at: 180 };
const observations = { inputs: [down, up], shifts: [], longTasks: [], scroll: [], geometry: [] };
const frame = (at: number, pixels: Buffer) => ({ at, pixels, file: `${at}.jpg` });

it("uses the trusted tap with an observed interval, and separates the later change", () => {
  const before = raster(),
    pressed = raster([[12, 7, 10, 8]]);
  const ready = raster([[40, 50, 145, 150]]);
  const body = raster([
    [40, 50, 145, 150],
    [20, 10, 280, 30],
  ]);
  const [result] = motionNumbers(
    [
      frame(86, before),
      frame(116, pressed),
      frame(205, ready),
      frame(480, ready),
      frame(490, body),
    ],
    observations,
    800,
    pose,
  );
  expect(result).toMatchObject({
    firstResponseMs: 14,
    firstTargetVisual: { correctedMs: 14, observedIntervalMs: [0, 16] },
    upMs: 80,
    downFrame: 1,
    settledMs: 105,
    finalSettledMs: 390,
    lateChanges: [{ atMs: 390, frame: 4 }],
  });
});

it("does not turn a background-only change into evidence of a local press", () => {
  const ambient = raster([[240, 180, 20, 10]]);
  const [result] = motionNumbers(
    [frame(80, raster()), frame(130, ambient)],
    observations,
    700,
    pose,
  );
  expect(result?.firstTargetVisual).toBeNull();
  expect(result?.firstVisual?.rawMs).toBe(30);
  expect(diff(ambient, ambient, thumbnail.width)).toEqual({
    count: 0,
    fraction: 0,
    box: undefined,
  });
});

it("does not claim response with no pre-input frame or with no visual change", () => {
  expect(
    motionNumbers([frame(116, raster())], observations, 700, pose)[0]?.firstResponseMs,
  ).toBeNull();
  expect(
    motionNumbers([frame(80, raster()), frame(116, raster())], observations, 700, pose)[0]
      ?.firstResponseMs,
  ).toBeNull();
});

it("reports a scroll stall only when movement resumes and detects a sampled overscroll return", () => {
  const sample = (at: number, y: number) => ({
    index: 0,
    at,
    x: 0,
    y,
    minX: 0,
    maxX: 0,
    maxY: 1000,
  });
  const trace = scrollNumbers(
    [sample(100, 0), sample(116, -3), sample(180, -3), sample(196, 0), sample(212, 0)],
    100,
  );
  expect(trace.returnedWithinBounds).toBe(true);
  expect(trace.stalls).toEqual([{ fromMs: 16, untilMs: 96 }]);
  expect(trace.samples.at(-1)?.velocityYPxSec).toBe(0);
});
