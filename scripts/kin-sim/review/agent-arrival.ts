// oxlint-disable effecttsgo/node-builtin-import -- offline proof of a recorded reply arriving in Chromium.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { Page } from "playwright-core";
import { writeJson } from "../capture/manifest.ts";

interface MotionFrame {
  readonly at: number;
  readonly jpg: Buffer;
}

/** Unlike a button packet, the anchor is a received chat item, not a fabricated tap. */
export async function startAgentArrival(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const frames: Array<MotionFrame> = [];
  await page.addInitScript(() => {
    const active = {
      samples: [] as Array<{
        at: number;
        top: number;
        height: number;
        viewport: number;
        composerY: number | null;
      }>,
    };
    Reflect.set(globalThis, "agentArrivalProbe", active);
    const frame = () => {
      const feed = document.querySelector(".scrollbar-gutter-both");
      const composer = document.querySelector("main textarea, main [contenteditable=true]");
      if (feed && active.samples.length < 1_500)
        active.samples.push({
          at: performance.now(),
          top: feed.scrollTop,
          height: feed.scrollHeight,
          viewport: feed.clientHeight,
          composerY: composer?.getBoundingClientRect().top ?? null,
        });
      if (active.samples.length < 1_500) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  cdp.on("Page.screencastFrame", ({ sessionId, data, metadata }) => {
    void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => undefined);
    if (metadata.timestamp !== undefined && frames.length < 600)
      frames.push({ at: metadata.timestamp * 1_000, jpg: Buffer.from(data, "base64") });
  });
  await cdp.send("Page.startScreencast", {
    format: "jpeg",
    quality: 86,
    maxWidth: 1440,
    maxHeight: 900,
  });
  return async (
    out: string | undefined,
    prompt: string,
    at: number | undefined,
    audit?: (raster: Buffer) => Promise<void>,
  ) => {
    if (out !== undefined && at !== undefined) await page.waitForTimeout(500);
    try {
      await cdp.send("Page.stopScreencast");
      if (out === undefined || at === undefined) return;
      const pre = frames.findLastIndex((frame) => frame.at < at);
      const after = frames.findIndex((frame) => frame.at >= at);
      if (pre < 0 || after < 0) throw new Error("Chromium did not bracket the reply arrival");
      const pick = [
        ...new Set([
          pre,
          after,
          ...[33, 100, 200, 400].map((gap) => frames.findIndex((frame) => frame.at >= at + gap)),
          frames.length - 1,
        ]),
      ]
        .filter((index) => index >= 0)
        .sort((a, b) => a - b);
      const beforeClock = performance.timeOrigin + performance.now();
      const probe = await page.evaluate(() => ({
        now: performance.now(),
        samples: (
          Reflect.get(globalThis, "agentArrivalProbe") as {
            samples: ReadonlyArray<{
              at: number;
              top: number;
              height: number;
              viewport: number;
              composerY: number | null;
            }>;
          }
        ).samples,
      }));
      const afterClock = performance.timeOrigin + performance.now();
      const anchorInRenderer = probe.now - ((beforeClock + afterClock) / 2 - at);
      const atWindow = probe.samples
        .filter((one) => one.at > anchorInRenderer - 200 && one.at < anchorInRenderer + 550)
        .map((one) => ({ ...one, at: Math.round(one.at - anchorInRenderer) }));
      await NodeFSP.mkdir(out, { recursive: true });
      const pictures = [];
      for (const index of pick) {
        const frame = frames[index]!;
        const name = `arrival-${index}.jpg`;
        await audit?.(frame.jpg);
        await NodeFSP.writeFile(NodePath.join(out, name), frame.jpg);
        pictures.push({ file: name, atMs: Math.round(frame.at - at) });
      }
      await writeJson(NodePath.join(out, "timeline.json"), {
        prompt,
        anchor: "First durable agent reply WebSocket event",
        viewport: page.viewportSize(),
        visualBracketMs: Math.round(frames[after]!.at - frames[pre]!.at),
        frames: pictures,
        renderer: atWindow,
        rendererClockBracketMs: Math.round(afterClock - beforeClock),
        note: "Chromium samples aligned by epoch. No trusted input, physical display, or continuous-frame latency claim.",
      });
      await NodeFSP.writeFile(
        NodePath.join(out, "index.html"),
        `<!doctype html><meta charset="utf-8"><title>Reply arrival</title>
<style>body{font:1rem/1.5 Avenir,Arial,sans-serif;margin:24px}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px}figure{margin:0}img{display:block;width:100%}</style>
<h1>Reply arrival</h1><p>Times relative to the first durable reply reaching the browser. <a href="timeline.json">Frame and scroll samples</a></p>
<section>${pictures.map(({ file, atMs }) => `<figure><img src="${file}" alt="Reply at ${atMs} ms"><figcaption>${atMs} ms</figcaption></figure>`).join("")}</section>`,
      );
    } finally {
      await cdp.detach().catch(() => undefined);
    }
  };
}
