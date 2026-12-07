// @effect-diagnostics nodeBuiltinImport:off globalTimers:off -- bounds the Chromium inspector stream.
import { afterBounded } from "../core/delay.ts";
import type { CDPSession, Page } from "playwright-core";

interface Event {
  readonly name: string;
  readonly ts: number;
  readonly dur?: number;
  readonly pid: number;
  readonly tid: number;
  readonly ph: string;
  readonly id?: string;
  readonly id2?: { readonly local?: string; readonly global?: string };
}

export async function traceMotion(cdp: CDPSession, page: Page) {
  await cdp.send("Performance.enable", { timeDomain: "timeTicks" });
  const browserNow = () => page.evaluate(() => performance.timeOrigin + performance.now());
  await cdp.send("Tracing.start", {
    categories: "benchmark,devtools.timeline,disabled-by-default-devtools.timeline.frame",
    transferMode: "ReturnAsStream",
  });
  return async () => {
    const lower = await browserNow();
    const { metrics } = await cdp.send("Performance.getMetrics");
    const upper = await browserNow();
    const ticks = metrics.find(({ name }) => name === "Timestamp")?.value;
    const complete = new Promise<string>((resolve, reject) => {
      const cancelTimer = afterBounded(15_000, () =>
        reject(new Error("Chromium did not finish the motion trace")),
      );
      cdp.once("Tracing.tracingComplete", ({ stream }) => {
        cancelTimer();
        if (stream) resolve(stream);
        else reject(new Error("Chromium returned no motion trace stream"));
      });
    });
    await cdp.send("Tracing.end");
    const handle = await complete;
    const chunks: string[] = [];
    try {
      let done = false;
      while (!done) {
        const { data, eof, base64Encoded } = await cdp.send("IO.read", { handle });
        chunks.push(base64Encoded ? Buffer.from(data, "base64").toString("utf8") : data);
        done = Boolean(eof);
      }
    } finally {
      await cdp.send("IO.close", { handle });
    }
    if (ticks === undefined) throw new Error("Chromium returned no trace clock");
    const bias = (upper + lower) / 2 - ticks * 1000;
    const { traceEvents } = JSON.parse(chunks.join("")) as { traceEvents: Event[] };
    const events = traceEvents
      .filter(({ name }) =>
        /^(?:DroppedFrame|BeginFrame|DrawFrame|FrameTiming|AnimationFrame|PipelineReporter|RunTask|FireAnimationFrame)$/.test(
          name,
        ),
      )
      .map(({ name, ts, dur, pid, tid, ph, id, id2 }) => ({
        name,
        at: ts / 1000 + bias,
        duration: (dur ?? 0) / 1000,
        pid,
        tid,
        ph,
        key: id2?.global
          ? `${name}:${id2.global}`
          : id2?.local || id
            ? `${name}:${pid}:${id2?.local ?? id}`
            : null,
      }));
    return { errorMs: (upper - lower) / 2, events };
  };
}

export type MotionTrace = Awaited<ReturnType<Awaited<ReturnType<typeof traceMotion>>>>;

export function frameTrace(trace: MotionTrace, start: number, end: number) {
  const events = trace.events
    .filter(({ at }) => at >= start && at < end)
    .map(({ at, ...event }) => ({
      ...event,
      atMs: Math.round((at - start) * 10) / 10,
    }));
  const frameNames = /^(?:FrameTiming|AnimationFrame|PipelineReporter)$/;
  const starts = new Map<string, (typeof events)[number]>();
  const longFrameEvents = [];
  for (const event of events) {
    if (!frameNames.test(event.name)) continue;
    if (event.duration > 16.7) longFrameEvents.push(event);
    if (!event.key) continue;
    if (event.ph === "b" || event.ph === "S") starts.set(event.key, event);
    if (event.ph === "e" || event.ph === "F") {
      const start = starts.get(event.key);
      if (start) {
        starts.delete(event.key);
        const duration = event.atMs - start.atMs;
        if (duration > 16.7) longFrameEvents.push({ ...start, duration });
      }
    }
  }
  return {
    source:
      "Chromium trace events in the action window; processes/threads retained; not an OS refresh count",
    alignmentErrorMs: trace.errorMs,
    dropped: events.some(({ name }) => name === "DrawFrame" || name === "DroppedFrame")
      ? events.filter(({ name }) => name === "DroppedFrame").length
      : null,
    longFrameEvents,
    longTasks: events.filter(({ name, duration }) => name === "RunTask" && duration > 50),
    events,
  };
}
