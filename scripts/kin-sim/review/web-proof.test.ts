// oxlint-disable effecttsgo/node-builtin-import -- loads the standalone browser fixture.

import * as NodeFSP from "node:fs/promises";
import { chromium } from "playwright-core";
import sharp from "sharp";
import { expect, it } from "vite-plus/test";
import { chromePath } from "../../kin-verify/web.ts";
import { brandState } from "../brand/state.ts";
import { probePress } from "../capture/motion-input.ts";
import { requireMotionBrand, requireScrollEvidence } from "./prove-web.ts";
import { needs } from "../kit/needs.ts";

it("rejects missing, stock, and non-web receipts before opening a browser", () => {
  expect(() => requireMotionBrand(undefined)).toThrow("branded Avalon Flow");
  expect(() => requireMotionBrand(brandState("commit", "web"))).toThrow("branded Avalon Flow");
  expect(() => requireMotionBrand(brandState("commit", "phone", "digest"))).toThrow(
    "branded Avalon Flow",
  );
  expect(requireMotionBrand(brandState("commit", "web", "digest")).variant).toBe("avalon-flow");
});

it("captures real mouse and touch held rasters; after-release substitutions fail the same check", async (ctx) => {
  needs(ctx, "chrome");
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
  try {
    for (const touch of [false, true]) {
      const page = await browser.newPage({
        viewport: { width: 390, height: 320 },
        isMobile: touch,
        hasTouch: touch,
      });
      await page.setContent(
        await NodeFSP.readFile(new URL("./fixtures/press.html", import.meta.url), "utf8"),
      );
      const { before, held, after, captureMs } = await probePress(page, page.getByRole("button"));
      const sample = (raster: Buffer) =>
        sharp(raster)
          .extract({ left: 35, top: 38, width: 1, height: 1 })
          .removeAlpha()
          .raw()
          .toBuffer();
      const check = async (raster: Buffer) =>
        expect([...(await sample(raster))]).toEqual([233, 30, 99]);
      expect([...(await sample(before))]).toEqual([20, 83, 45]);
      expect(captureMs[0]).toBeGreaterThan(50);
      await check(held);
      await expect(check(after)).rejects.toThrow();
      await expect(check(before)).rejects.toThrow();
      await page.context().close();
    }
  } finally {
    await browser.close();
  }
});

it("refuses the old one-frame wheel teleport and refuses a drag without momentum", () => {
  expect(() =>
    requireScrollEvidence({ input: "wheel burst", changedFrames: 1, momentumFrames: 0 }, 1440),
  ).toThrow("15 moving frames");
  expect(() =>
    requireScrollEvidence({ input: "touch drag", changedFrames: 16, momentumFrames: 0 }, 390),
  ).toThrow("post-release momentum");
  expect(() =>
    requireScrollEvidence({ input: "touch drag", changedFrames: 16, momentumFrames: 3 }, 390),
  ).not.toThrow();
});
