// @effect-diagnostics nodeBuiltinImport:off -- writes native Chromium screencast artifacts.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { Page } from "playwright-core";
import sharp from "sharp";
import { writeJson } from "./manifest.ts";
import type { WebAction } from "../types.ts";

interface Input {
  readonly index: number;
  readonly action: WebAction["do"];
  readonly at: number;
  readonly x?: number;
  readonly y?: number;
}

interface Entry {
  readonly at: number;
  readonly duration: number;
  readonly value?: number;
  readonly hadRecentInput?: boolean;
}

interface Observations {
  readonly inputs: ReadonlyArray<Input>;
  readonly shifts: ReadonlyArray<Entry>;
  readonly longTasks: ReadonlyArray<Entry>;
}

interface Frame {
  readonly at: number;
  readonly pixels: Buffer;
  readonly file: string;
}

const QUIET_MS = 150;
const MAX_RESPONSE_MS = 2_000;
const longGapMs = 100;
const thumbnail = { width: 160, height: 100 };

function change(a: Buffer, b: Buffer) {
  let differing = 0;
  for (let i = 0; i < a.length; i += 3) {
    if (
      Math.max(
        Math.abs(a[i]! - b[i]!),
        Math.abs(a[i + 1]! - b[i + 1]!),
        Math.abs(a[i + 2]! - b[i + 2]!),
      ) > 16
    )
      differing++;
  }
  return differing / (a.length / 3);
}

export function motionNumbers(
  frames: ReadonlyArray<Pick<Frame, "at" | "pixels">>,
  observed: Observations,
  ended: number,
) {
  const activity = frames.slice(1).flatMap((frame, index) => {
    const fraction = change(frames[index]!.pixels, frame.pixels);
    return fraction > 0.0005 ? [{ at: frame.at, fraction, index: index + 1 }] : [];
  });
  const actions = observed.inputs.filter(
    (input, index, all) => !all.slice(0, index).some((seen) => seen.index === input.index),
  );
  return actions.map((input, index) => {
    const until = actions[index + 1]?.at ?? ended;
    const changed = activity.filter(({ at }) => at >= input.at && at < until);
    const first =
      frames[0] !== undefined &&
      frames[0].at < input.at &&
      changed[0]?.at !== undefined &&
      changed[0].at <= input.at + MAX_RESPONSE_MS
        ? changed[0]
        : undefined;
    const gap = changed.findIndex((item, i) => i > 0 && item.at - changed[i - 1]!.at > QUIET_MS);
    const burst = first ? changed.slice(0, gap < 0 ? undefined : gap) : [];
    const last = burst.at(-1);
    const relative = (at: number) => Math.round(at - input.at);
    const settled = last !== undefined && until - last.at >= QUIET_MS;
    return {
      ...input,
      firstResponseMs: first === undefined ? null : relative(first.at),
      settledMs: settled ? relative(last.at) : null,
      burstFrames: burst.length,
      stalledFramesAtMs: burst.flatMap(({ at }, i) =>
        i > 0 && at - burst[i - 1]!.at > longGapMs ? [relative(at)] : [],
      ),
      lateChanges: changed
        .slice(burst.length)
        .map(({ at, fraction }) => ({ atMs: relative(at), changePct: fraction * 100 })),
      peakChangePct: Math.max(0, ...burst.map(({ fraction }) => fraction * 100)),
      lateLayoutShifts: settled
        ? observed.shifts
            .filter(({ at }) => at > last.at && at < until)
            .map(({ at, ...entry }) => ({ ...entry, atMs: relative(at) }))
        : [],
      longTasks: observed.longTasks
        .filter(({ at, duration }) => at + duration >= input.at && at < until)
        .map(({ at, duration }) => ({ atMs: relative(at), duration })),
    };
  });
}

export async function startMotion(
  page: Page,
  dir: string,
  audit?: (shot: Buffer) => Promise<void>,
) {
  await NodeFSP.mkdir(NodePath.join(dir, "frames"), { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  const raw: Array<{ at: number; jpg: Buffer }> = [];
  const limit = 3_600;
  let discarded = 0;
  cdp.on("Page.screencastFrame", ({ sessionId, data, metadata }) => {
    void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => undefined);
    if (metadata.timestamp === undefined || raw.length >= limit) {
      discarded++;
      return;
    }
    raw.push({ at: metadata.timestamp * 1_000, jpg: Buffer.from(data, "base64") });
  });
  await cdp.send("Page.startScreencast", {
    format: "jpeg",
    quality: 78,
    maxWidth: 960,
    maxHeight: 900,
  });
  return {
    step: async (index: number, action: WebAction["do"]) =>
      page.evaluate(`globalThis.kinSimMotion.step = ${JSON.stringify({ index, action })}`),
    stop: async () => {
      await page.waitForTimeout(800);
      const ended = performance.timeOrigin + performance.now();
      await cdp.send("Page.stopScreencast");
      await cdp.detach();
      const observed = (await page.evaluate(
        "globalThis.kinSimMotion.observations",
      )) as Observations;
      if (audit) for (const { jpg } of raw) await audit(jpg);
      const frames: Frame[] = [];
      for (const { at, jpg } of raw.sort((a, b) => a.at - b.at)) {
        const file = `frames/${String(frames.length).padStart(4, "0")}.jpg`;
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
      const sample = raw.filter((_, i) => i % Math.max(1, Math.ceil(raw.length / 10)) === 0);
      if (sample.length > 0) {
        const tiles = await Promise.all(
          sample.map(({ jpg }) =>
            sharp(jpg)
              .resize(thumbnail.width, thumbnail.height, { fit: "contain" })
              .png()
              .toBuffer(),
          ),
        );
        await sharp({
          create: {
            width: thumbnail.width * tiles.length,
            height: thumbnail.height,
            channels: 3,
            background: "#171717",
          },
        })
          .composite(tiles.map((input, i) => ({ input, left: i * thumbnail.width, top: 0 })))
          .png()
          .toFile(NodePath.join(dir, "filmstrip.png"));
      }
      const actions = motionNumbers(frames, observed, ended);
      const taps = actions.flatMap((entry, index) =>
        entry.action !== "tap" || entry.firstResponseMs === null || entry.settledMs === null
          ? []
          : [
              {
                tap: index + 1,
                atMs: Math.round(entry.at - (frames[0]?.at ?? entry.at)),
                firstResponseMs: entry.firstResponseMs,
                settledMs: entry.settledMs,
                stalledFramesAtMs: entry.stalledFramesAtMs,
                lateChanges: entry.lateChanges.map((late) => ({
                  fromMs: late.atMs,
                  toMs: late.atMs,
                  areaPct: late.changePct,
                })),
              },
            ],
      );
      await writeJson(NodePath.join(dir, "motion.json"), {
        source:
          "Chromium screencast; stalls are gaps in changed frames, not GPU presentation counts",
        discarded,
        inputs: observed.inputs,
        frames: frames.map(({ at, file }) => ({ at, file })),
        actions,
        taps,
      });
    },
  };
}
