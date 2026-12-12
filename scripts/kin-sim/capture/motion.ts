// oxlint-disable effecttsgo/node-builtin-import -- writes Chromium capture artifacts.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { Page } from "playwright-core";
import sharp from "sharp";
import type { WebAction } from "../types.ts";
import { writeJson } from "./manifest.ts";
import { motionNumbers, thumbnail, type Frame, type Observations } from "./motion-analysis.ts";
import { packet } from "./motion-artifacts.ts";
import { paintOpportunity, rendererNow, scrollGesture } from "./motion-input.ts";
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
  const raw: Array<{
    at: number;
    jpg: Buffer;
    source: "screencast" | "pre-dispatch-raster" | "post-dispatch-raster";
  }> = [];
  const axe = new Map<number, string>();
  let stepIndex = -1;
  let selected = false;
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
  const arm = (index: number, action: WebAction["do"] | undefined) =>
    page.evaluate(
      (step) => {
        const motion = Reflect.get(window, "kinSimMotion");
        if (step) motion.arm();
        motion.step = step;
      },
      action ? { index, action } : undefined,
    );
  const sampleRaster = async (source: "pre-dispatch-raster" | "post-dispatch-raster") => {
    await paintOpportunity(page);
    const { data } = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 90 });
    raw.push({
      at: await rendererNow(page),
      jpg: Buffer.from(data, "base64"),
      source,
    });
  };
  return {
    step: async (index: number, action: WebAction["do"]) => {
      stepIndex = index;
      const focus: number | undefined = await page.evaluate(
        () => Reflect.get(window, "kinSimMotion").focus,
      );
      selected = focus === undefined || focus === index;
      const observed = selected && (action === "tap" || action === "scroll" || action === "type");
      if (observed)
        axe.set(index, await page.locator("body").ariaSnapshot({ timeout: webTimeout }));
      await arm(index, observed ? action : undefined);
    },
    perform: async (step: WebAction, fallback: () => Promise<void>) => {
      if (!selected) return fallback();
      if (step.do === "tap" && step.target && !step.value && !step.target.startsWith("sim:")) {
        await arm(stepIndex, undefined);
        const target = targetOf(page, step.target, "tap").filter({ visible: true }).first();
        const touch = await page.evaluate(() => navigator.maxTouchPoints > 0);
        if (touch) await target.tap({ trial: true });
        else await target.hover();
        await sampleRaster("pre-dispatch-raster");
        await arm(stepIndex, step.do);
        // A normal click/tap, never the separately replayed hold used for the press crop.
        if (touch) await target.tap();
        else await target.click();
        return;
      }
      if (step.do === "scroll" && step.target && Number.isFinite(Number(step.value))) {
        const target = targetOf(page, step.target, "scroll").filter({ visible: true }).first();
        await target.waitFor();
        const box = await target.boundingBox();
        if (!box) throw new Error("Scroll target disappeared before dispatch");
        await sampleRaster("pre-dispatch-raster");
        return scrollGesture(page, cdp, box, Number(step.value));
      }
      if (step.do === "type") await sampleRaster("pre-dispatch-raster");
      return fallback();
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
        await sampleRaster("post-dispatch-raster");
        const end = await rendererNow(page);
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
        const frames: Frame[] = [];
        for (const { at, jpg } of capture) {
          frames.push({
            at,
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
              audit,
            ),
          );
        const taps = actions
          .filter(
            (entry) =>
              entry.action === "tap" && entry.firstResponseMs !== null && entry.settledMs !== null,
          )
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
          frames: frames.map(({ at }, index) => ({
            at,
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
