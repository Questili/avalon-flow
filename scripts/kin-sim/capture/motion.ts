// @effect-diagnostics nodeBuiltinImport:off -- writes Chromium capture artifacts.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { Page } from "playwright-core";
import sharp from "sharp";
import type { WebAction } from "../types.ts";
import { writeJson } from "./manifest.ts";
import { motionNumbers, thumbnail, type Frame, type Observations } from "./motion-analysis.ts";
import { packet } from "./motion-artifacts.ts";
import { targetOf, webTimeout } from "./web-actions.ts";
import { traceMotion } from "./motion-trace.ts";

export async function startMotion(
  page: Page,
  dir: string,
  audit?: (shot: Buffer) => Promise<void>,
) {
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Motion needs a fixed viewport");
  if (await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches))
    throw new Error("Motion capture requires a no-preference pose");

  const cdp = await page.context().newCDPSession(page);
  const raw: Array<{ at: number; jpg: Buffer; source: "screencast" | "pre-dispatch-raster" }> = [];
  const axe = new Map<number, string>();
  const holds = new Map<number, { jpg: Buffer; before: number; after: number }>();
  let stepIndex = -1;
  const limit = 600;
  let discarded = 0;
  let ended = false;
  cdp.on("Page.screencastFrame", ({ sessionId, data, metadata }) => {
    void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => undefined);
    if (metadata.timestamp === undefined || raw.length >= limit) {
      discarded++;
      return;
    }
    raw.push({
      at: metadata.timestamp * 1000,
      jpg: Buffer.from(data, "base64"),
      source: "screencast",
    });
  });
  const stopTrace = await traceMotion(cdp, page);
  await cdp.send("Page.startScreencast", {
    format: "jpeg",
    quality: 90,
    maxWidth: 1600,
    maxHeight: 1200,
  });
  const now = () => page.evaluate(() => performance.timeOrigin + performance.now());
  const raster = async () => {
    const before = await now();
    const { data } = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 95 });
    return { jpg: Buffer.from(data, "base64"), before, after: await now() };
  };
  const baseline = async () => {
    const shot = await raster();
    raw.push({ at: shot.after, jpg: shot.jpg, source: "pre-dispatch-raster" });
  };
  return {
    step: async (index: number, action: WebAction["do"]) => {
      stepIndex = index;
      if (action === "tap" || action === "scroll" || action === "type")
        axe.set(index, await page.locator("body").ariaSnapshot({ timeout: webTimeout }));
      const observed = action === "tap" || action === "scroll" || action === "type";
      await page.evaluate(
        `globalThis.kinSimMotion.step = ${observed ? JSON.stringify({ index, action }) : "undefined"}`,
      );
    },
    perform: async (step: WebAction, fallback: () => Promise<void>) => {
      if (
        step.do !== "tap" ||
        step.ms === undefined ||
        step.ms < 40 ||
        !step.target ||
        step.target.startsWith("sim:")
      ) {
        if (step.do === "scroll") await baseline();
        return fallback();
      }
      const hold = Math.min(step.ms, 1200);
      const target = targetOf(page, step.target, "tap").filter({ visible: true }).first();
      await page.evaluate("globalThis.kinSimMotion.step = undefined");
      await target.click({ trial: true });
      axe.set(stepIndex, await page.locator("body").ariaSnapshot({ timeout: webTimeout }));
      const box = await target.boundingBox();
      if (!box) throw new Error("Motion tap target disappeared before dispatch");
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      const touch = await page.evaluate(() => navigator.maxTouchPoints > 0);
      if (!touch) await page.mouse.move(x, y);
      await baseline();
      await page.evaluate(
        `globalThis.kinSimMotion.step = ${JSON.stringify({ index: stepIndex, action: step.do })}`,
      );
      const drawHeld = async () => {
        await page.waitForTimeout(hold);
        holds.set(stepIndex, await raster());
      };
      if (touch) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
        try {
          await drawHeld();
        } finally {
          await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        }
      } else {
        await page.mouse.down();
        try {
          await drawHeld();
        } finally {
          await page.mouse.up();
        }
      }
    },
    stop: async (retain = true) => {
      if (ended) return;
      ended = true;
      try {
        if (!retain) {
          await cdp.send("Page.stopScreencast");
          await stopTrace();
          return;
        }
        await page.waitForTimeout(1500);
        const observed = (await page.evaluate(
          "globalThis.kinSimMotion.observations",
        )) as Observations;
        const end = await page.evaluate(() => performance.timeOrigin + performance.now());
        await cdp.send("Page.stopScreencast");
        const trace = await stopTrace();
        const axAfter = await page.locator("body").ariaSnapshot({ timeout: webTimeout });
        const earliest = observed.inputs[0]?.at;
        if (earliest === undefined) throw new Error("No trusted input reached the motion probe");
        if (discarded)
          throw new Error(`Motion recording exceeded its frame budget (${discarded} discarded)`);
        const sorted = raw.sort((a, b) => a.at - b.at);
        const first = sorted.findLastIndex(({ at }) => at < earliest);
        const capture = sorted.slice(Math.max(0, first));
        if (first < 0 || capture.length < 2)
          throw new Error("Screencast did not bracket any trusted input");
        await NodeFSP.mkdir(NodePath.join(dir, "frames"), { recursive: true });
        const frames: Frame[] = [];
        for (const { at, jpg } of capture) {
          const file = `frames/${String(frames.length).padStart(4, "0")}.jpg`;
          await audit?.(jpg);
          await NodeFSP.writeFile(NodePath.join(dir, file), jpg);
          frames.push({
            at,
            file,
            pixels: await sharp(jpg)
              .resize(thumbnail.width, thumbnail.height, { fit: "fill" })
              .removeAlpha()
              .raw()
              .toBuffer(),
          });
        }
        const actions = motionNumbers(frames, observed, end, viewport);
        const jpgs = capture.map(({ jpg }) => jpg);
        const folders: string[] = [];
        for (const action of actions)
          folders.push(
            await packet(
              dir,
              action,
              frames,
              jpgs,
              trace,
              viewport,
              axe.get(action.index),
              axAfter,
              holds.get(action.index),
              audit,
            ),
          );
        const taps = actions
          .filter((entry) => entry.action === "tap")
          .map((entry, index) => ({
            tap: index + 1,
            atMs: Math.round(entry.at - frames[0]!.at),
            firstResponseMs: entry.firstResponseMs,
            settledMs: entry.settledMs,
            stalledFramesAtMs: entry.stalledFramesAtMs,
            lateChanges: entry.lateChanges.map((late) => ({
              fromMs: late.atMs,
              toMs: late.atMs,
              areaPct: late.changePct,
            })),
          }));
        const firstStrip = NodePath.join(dir, folders[0]!, "frame-diffs-1.png");
        await NodeFSP.copyFile(firstStrip, NodePath.join(dir, "filmstrip.png"));
        await writeJson(NodePath.join(dir, "motion.json"), {
          source:
            "Trusted browser event timestamps and Chromium compositor screencast metadata; frame gaps are not app stalls",
          reducedMotion: "no-preference",
          analysisResolution: thumbnail,
          viewport,
          traceAlignmentErrorMs: trace.errorMs,
          discarded,
          inputs: observed.inputs,
          frames: frames.map(({ at, file }, index) => ({
            at,
            file,
            source: capture[index]!.source,
          })),
          actions: actions.map((action, index) => ({ ...action, packet: folders[index] })),
          taps,
        });
      } finally {
        await cdp.detach().catch(() => undefined);
      }
    },
  };
}
