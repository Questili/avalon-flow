import type { WebAction } from "../types.ts";

export type Box = readonly [number, number, number, number];

export interface Input {
  readonly index: number;
  readonly action: WebAction["do"];
  readonly observedAt?: number;
  readonly type: "pointerdown" | "pointerup" | "pointercancel" | "input" | "wheel";
  readonly at: number;
  readonly x?: number;
  readonly y?: number;
  readonly label: string;
  readonly box?: Box;
  readonly probeMs: number;
}

interface Entry {
  readonly at: number;
  readonly duration: number;
  readonly value?: number;
  readonly hadRecentInput?: boolean;
}

export interface Scroll {
  readonly index: number;
  readonly at: number;
  readonly x: number;
  readonly y: number;
  readonly minX: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface Observations {
  readonly inputs: ReadonlyArray<Input>;
  readonly shifts: ReadonlyArray<Entry>;
  readonly longTasks: ReadonlyArray<Entry>;
  readonly scroll: ReadonlyArray<Scroll>;
  readonly geometry: ReadonlyArray<{ index: number; at: number; box: Box | null }>;
}

export interface Frame {
  readonly at: number;
  readonly pixels: Buffer;
  readonly file: string;
}

export const thumbnail = { width: 320, height: 240 };
const QUIET_MS = 150;
const RESPONSE_MS = 2_000;
const PIXEL_THRESHOLD = 20;
const SCENE_MIN = 0.0005;

export function diff(a: Buffer, b: Buffer, width: number, region?: Box) {
  let count = 0;
  const height = b.length / 3 / width;
  const [rx, ry, rw, rh] = region ?? [0, 0, width, height];
  const x0 = Math.max(0, Math.floor(rx));
  const y0 = Math.max(0, Math.floor(ry));
  const x1 = Math.min(width, Math.ceil(rx + rw));
  const y1 = Math.min(height, Math.ceil(ry + rh));
  let left = width,
    top = height,
    right = -1,
    bottom = -1;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 3;
      if (
        Math.abs(a[i]! - b[i]!) <= PIXEL_THRESHOLD &&
        Math.abs(a[i + 1]! - b[i + 1]!) <= PIXEL_THRESHOLD &&
        Math.abs(a[i + 2]! - b[i + 2]!) <= PIXEL_THRESHOLD
      )
        continue;
      count++;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  const area = (x1 - x0) * (y1 - y0);
  return {
    count,
    fraction: area > 0 ? count / area : 0,
    box: count ? ([left, top, right - left + 1, bottom - top + 1] as const) : undefined,
  };
}

const round = (ms: number) => Math.round(ms * 10) / 10;

export function scrollNumbers(samples: ReadonlyArray<Scroll>, at: number) {
  const trace = samples.map(({ at: time, ...sample }, i) => {
    const previous = samples[i - 1];
    const dt = previous ? time - previous.at : null;
    return {
      ...sample,
      atMs: round(time - at),
      velocityYPxSec: dt && previous ? round(((sample.y - previous.y) * 1000) / dt) : null,
      beyondBounds:
        sample.y < -1 ||
        sample.y > sample.maxY + 1 ||
        sample.x < sample.minX - 1 ||
        sample.x > sample.maxX + 1,
    };
  });
  const moving = trace.filter(
    ({ velocityYPxSec }) => velocityYPxSec !== null && velocityYPxSec !== 0,
  );
  return {
    source:
      "Renderer rAF sampling of DOM scroll offsets; compositor/OS overscroll may not be exposed",
    samples: trace,
    returnedWithinBounds: trace.some((s) => s.beyondBounds) && trace.at(-1)?.beyondBounds === false,
    stalls: moving.slice(1).flatMap((sample, index) => {
      const since = moving[index]!.atMs;
      return sample.atMs - since >= 50 ? [{ fromMs: since, untilMs: sample.atMs }] : [];
    }),
  };
}

export function motionNumbers(
  frames: ReadonlyArray<Frame>,
  observed: Observations,
  ended: number,
  viewport: { width: number; height: number },
) {
  const actions = new Map<number, Input>();
  for (const input of observed.inputs) {
    if (input.type !== "pointerup" && input.type !== "pointercancel" && !actions.has(input.index))
      actions.set(input.index, input);
  }
  const ordered = [...actions.values()];
  return ordered.map((input, index) => {
    const until = ordered[index + 1]?.at ?? ended;
    const baseline = frames.findLastIndex((frame) => frame.at < input.at);
    const release = observed.inputs.find(
      (sample) => sample.index === input.index && sample.type === "pointerup",
    );
    const cancel = observed.inputs.find(
      (sample) => sample.index === input.index && sample.type === "pointercancel",
    );
    const up = release?.observedAt ?? release?.at;
    const rel = (at: number) => round(at - input.at);
    const r = input.box;
    const region: Box | undefined = r
      ? [
          (r[0] * thumbnail.width) / viewport.width,
          (r[1] * thumbnail.height) / viewport.height,
          (r[2] * thumbnail.width) / viewport.width,
          (r[3] * thumbnail.height) / viewport.height,
        ]
      : undefined;

    const changes =
      baseline < 0
        ? []
        : frames.slice(baseline + 1).flatMap((frame, i) => {
            if (frame.at >= until) return [];
            const id = i + baseline + 1;
            const previous = frames[id - 1]!;
            const whole = diff(previous.pixels, frame.pixels, thumbnail.width);
            const local = region && diff(previous.pixels, frame.pixels, thumbnail.width, region);
            return [
              {
                id,
                at: frame.at,
                atMs: rel(frame.at),
                changePct: whole.fraction * 100,
                box: whole.box,
                localPct: local ? local.fraction * 100 : null,
                localVisible: local !== undefined && local.count >= 4 && local.fraction >= 0.002,
              },
            ];
          });
    const moving = changes.filter(
      (entry) => entry.changePct >= SCENE_MIN * 100 || entry.localVisible,
    );
    const first = moving.find(({ at }) => at - input.at <= RESPONSE_MS);
    const local = changes.find((entry) => entry.localVisible && entry.at - input.at <= RESPONSE_MS);
    const visual = (entry: typeof first) => {
      if (!entry) return null;
      const high = Math.max(0, entry.atMs);
      const low = Math.max(0, rel(frames[entry.id - 1]!.at) - input.probeMs);
      return {
        frame: entry.id,
        rawMs: high,
        probeMs: round(input.probeMs),
        correctedMs: round(Math.max(0, high - input.probeMs)),
        observedIntervalMs: [round(low), high],
      };
    };

    const boundary = moving.findIndex(
      (item, i) => i > 0 && item.at - Math.max(moving[i - 1]!.at, up ?? -Infinity) > QUIET_MS,
    );
    const burst = first ? moving.slice(0, boundary < 0 ? undefined : boundary) : [];
    const last = burst.at(-1);
    const final = moving.at(-1);
    const quiet = (entry: typeof last) => entry !== undefined && until - entry.at >= QUIET_MS;
    const down = changes.find(({ at }) => up !== undefined && at < up);
    const firstVisual = visual(first);
    const sampleWindow = firstVisual?.observedIntervalMs;
    const sparse = sampleWindow !== undefined && sampleWindow[1]! - sampleWindow[0]! > 100;
    return {
      ...input,
      baseline,
      upMs: up === undefined ? null : rel(up),
      cancelMs: cancel ? rel(cancel.at) : null,
      windowMs: rel(until),
      firstResponseMs: sparse ? null : (firstVisual?.correctedMs ?? null),
      latencyStatus: sparse
        ? "unknown, sparse screencast samples"
        : firstVisual
          ? "sampled visual change"
          : "unknown, no visual change resolved",
      firstVisual,
      firstTargetVisual: visual(local),
      downFrame: down?.id ?? null,
      settledMs: quiet(last) ? last!.atMs : null,
      finalSettledFrame: quiet(final) ? final!.id : null,
      finalSettledMs: quiet(final) ? final!.atMs : null,
      burstFrames: burst.length,
      stalledFramesAtMs: [],
      lateChanges: moving.slice(burst.length).map(({ atMs, changePct, box, id }) => ({
        atMs,
        changePct,
        box,
        frame: id,
      })),
      peakChangePct: Math.max(0, ...burst.map(({ changePct }) => changePct)),
      lateLayoutShifts: quiet(last)
        ? observed.shifts
            .filter(({ at }) => at > last!.at && at < until)
            .map(({ at, ...entry }) => ({ ...entry, atMs: rel(at) }))
        : [],
      longTasks: observed.longTasks
        .filter(({ at, duration }) => at + duration >= input.at && at < until)
        .map(({ at, duration }) => ({ atMs: rel(at), duration })),
      geometry: observed.geometry
        .filter(({ index }) => index === input.index)
        .map(({ at, box }) => ({ atMs: rel(at), box })),
      scroll: scrollNumbers(
        observed.scroll.filter(({ index }) => index === input.index),
        input.at,
      ),
      changes,
    };
  });
}
