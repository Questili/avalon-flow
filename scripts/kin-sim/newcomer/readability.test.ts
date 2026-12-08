import { expect, it } from "vite-plus/test";
import { closerPicture } from "./pictures.ts";
import { closerRegion, validate } from "./protocol.ts";
import {
  measureSmallTextReadability,
  renderReadabilityScreen,
  readabilityScreens,
} from "./readability.ts";
import { workerInput, words } from "./shell.ts";
import { needs } from "../kit/needs.ts";

it("accepts explicit region coordinates for look-closer and clamps to the viewport", async () => {
  expect(validate({ command: "look-closer", args: [64, 150, 260, 42] })).toEqual({
    command: "look-closer",
    args: [64, 150, 260, 42],
  });
  expect(workerInput(words("look-closer 64 150 260 42"))).toEqual({
    command: "look-closer",
    args: [64, 150, 260, 42],
  });
  expect(() => validate({ command: "look-closer", args: [64, 150, 0, 42] })).toThrow(
    "Invalid arguments",
  );
  expect(() => validate({ command: "look-closer", args: [64, 150, 260] })).toThrow(
    "Invalid arguments",
  );
  expect(closerRegion({ command: "look-closer", args: [64, 150, 260, 42] })).toEqual({
    x: 64,
    y: 150,
    width: 260,
    height: 42,
  });

  const screen = readabilityScreens[0]!;
  const png = await renderReadabilityScreen(screen);
  const crop = await closerPicture(
    png,
    { width: screen.width, height: screen.height },
    {
      x: 1300,
      y: 880,
      width: 300,
      height: 100,
    },
  );
  expect(crop).toMatchObject({
    origin: { x: 1300, y: 880 },
    imageWidth: 140,
    imageHeight: 20,
  });
});

it("measures small-text readability before (quick look) and after (region zoom) with local OCR", async (ctx) => {
  needs(ctx, "tesseract");
  const report = await measureSmallTextReadability();
  expect(report.total).toBe(12);
  expect(report.zoomReadable).toBeGreaterThan(report.quickLookReadable);
  expect(report.zoomReadable).toBeGreaterThanOrEqual(10);
  expect(report.quickLookReadable).toBeLessThanOrEqual(4);
});
