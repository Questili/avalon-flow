// oxlint-disable effecttsgo/node-builtin-import -- writes review packets.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import { writeJson } from "./manifest.ts";
import { diff, motionNumbers, selectTrajectory, thumbnail, type Frame } from "./motion-analysis.ts";
import { frameTrace, type MotionTrace } from "./motion-trace.ts";

type Action = ReturnType<typeof motionNumbers>[number];
type Audit = (shot: Buffer) => Promise<void>;
const xml = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const svg = (w: number, h: number, body: string) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`);
const text = (x: number, y: number, value: string) =>
  `<text x="${x}" y="${y}" font-size="12" font-family="sans-serif" fill="white">${xml(value)}</text>`;

export async function packet(
  root: string,
  action: Action,
  frames: readonly Frame[],
  jpgs: readonly Buffer[],
  trace: MotionTrace,
  viewport: { width: number; height: number },
  axBefore: string | undefined,
  axAfter: string,
  audit?: Audit,
) {
  const dir = NodePath.join(root, `action-${String(action.index + 1).padStart(2, "0")}`);
  await NodeFSP.mkdir(dir, { recursive: true });
  const store = async (name: string, image: Buffer) => {
    await audit?.(image);
    await NodeFSP.writeFile(NodePath.join(dir, name), image);
  };
  const copy = async (name: string, id: number | null | undefined) => {
    if (id === null || id === undefined || id < 0 || !jpgs[id]) return;
    await store(name, jpgs[id]);
  };
  await copy("before.jpg", action.baseline);
  await copy("touch-down.jpg", action.downFrame);
  await copy("first-response.jpg", action.firstVisual?.frame);
  await copy(
    action.finalSettledFrame === null ? "last-observed.jpg" : "settled.jpg",
    action.finalSettledFrame ?? action.lastObservedFrame,
  );
  const late = action.lateChanges;
  if (late.length) {
    await copy("before-late-change.jpg", late[0]!.frame - 1);
    await copy("late-change.jpg", late[0]!.frame);
  }
  const first500 = action.changes.filter(({ atMs }) => atMs <= 500);
  const keys = [
    ...new Set([
      action.baseline,
      action.firstVisual?.frame,
      ...[100, 200, 300, 450].map((at) => first500.find((sample) => sample.atMs >= at)?.id),
      action.lateChanges[0]?.frame,
      action.finalSettledFrame ?? action.lastObservedFrame,
    ]),
  ]
    .filter((id): id is number => id !== undefined && id >= 0)
    .sort((a, b) => a - b);
  const { box } = action;
  const maxWidth = Math.min(viewport.width, 480);
  const tile = {
    width: maxWidth,
    height: Math.round((maxWidth * viewport.height) / viewport.width),
  };
  await strips(
    "frame-diffs",
    keys,
    tile,
    async (id) => {
      const frame = frames[id]!;
      const current = await sharp(jpgs[id]!)
        .resize(tile.width, tile.height, { fit: "fill" })
        .removeAlpha()
        .raw()
        .toBuffer();
      const previousJpg = jpgs[id - 1];
      const previous =
        previousJpg &&
        (await sharp(previousJpg)
          .resize(tile.width, tile.height, { fit: "fill" })
          .removeAlpha()
          .raw()
          .toBuffer());
      const delta = previous && diff(previous, current, tile.width);
      const highlight = delta && delta.box;
      const outline = highlight
        ? `<rect x="${highlight[0]}" y="${highlight[1]}" width="${highlight[2]}" height="${highlight[3]}" fill="none" stroke="#ea5448" stroke-width="1"/>`
        : "";
      const picture = await sharp(current, { raw: { ...tile, channels: 3 } })
        .composite(outline ? [{ input: svg(tile.width, tile.height, outline) }] : [])
        .png()
        .toBuffer();
      return {
        picture,
        caption: `${Math.round(frame.at - action.at)} ms · ${((delta ? delta.fraction : 0) * 100).toFixed(1)}% Δ`,
      };
    },
    store,
  );
  const timing = frameTrace(trace, action.at, action.at + action.windowMs);
  await writeJson(NodePath.join(dir, "frame-trace.json"), timing);
  await writeJson(NodePath.join(dir, "scroll.json"), action.scroll);
  await writeJson(NodePath.join(dir, "transition-curve.json"), {
    source: "Renderer rAF: finite Web Animations targets; not a display-present trace",
    timeOrigin: action.activation,
    tracks: action.trajectories,
  });
  const narration = await summarizeMotion(action, store);
  await NodeFSP.writeFile(
    NodePath.join(dir, "narration.txt"),
    `${action.action} ${action.label}: ${narration}.\n`,
  );
  await NodeFSP.writeFile(
    NodePath.join(dir, "a11y-walk.txt"),
    [
      "Browser accessibility snapshot order; not spoken order or actual Tab traversal.",
      "",
      "Before action",
      axBefore ?? "(not sampled)",
      "",
      "After recording",
      axAfter,
      "",
    ].join("\n"),
  );
  await writeJson(NodePath.join(dir, "timeline.json"), {
    ...action,
    narration,
    frameTiming: { dropped: timing.dropped, alignmentErrorMs: timing.alignmentErrorMs },
    diffBoxUnits: `${thumbnail.width} × ${thumbnail.height} analysis raster`,
    targetBoxCssPx: box,
    note: "Screencast samples pixels, not every physical display frame. Pixel attribution is a candidate, not proof of application state. Quick-tap timing does not include a held probe. A touch-down still is present only if a local pixel change was sampled before release.",
  });
  return NodePath.basename(dir);
}

export async function summarizeMotion(
  action: Action,
  store: (name: string, image: Buffer) => Promise<void>,
) {
  const late = action.lateChanges;
  const track = selectTrajectory(action.trajectories);
  const series =
    action.scroll.samples.length > 1
      ? {
          title: "Scroll position and velocity",
          position: "Scroll offset (CSS px)",
          speed: "Velocity (CSS px/s)",
          points: action.scroll.samples.map(({ atMs, y, velocityYPxSec }) => ({
            atMs,
            value: y,
            speed: velocityYPxSec,
          })),
          release: action.scroll.releaseMs,
        }
      : track?.quality === "sampled"
        ? (() => {
            const firstMotion = track.samples.findIndex(({ moving }) => moving);
            const lastMotion = track.samples.findLastIndex(({ moving }) => moving);
            const samples = track.samples.slice(Math.max(0, firstMotion - 2), lastMotion + 4);
            const start = samples[0]!.box;
            const travel = samples.some(({ pxPerSec }) => (pxPerSec ?? 0) >= 5);
            return {
              title: track.label,
              position: travel ? "Box displacement from first sample (CSS px)" : "Opacity",
              speed: travel ? "Box speed (CSS px/s)" : "Opacity change/s",
              points: samples.map(({ atMs, box, opacity, pxPerSec, opacityPerSec }) => ({
                atMs,
                value: travel ? Math.hypot(...box.map((p, i) => p - start[i]!)) : opacity,
                speed: travel ? pxPerSec : opacityPerSec,
              })),
              release: null,
            };
          })()
        : undefined;
  if (series) {
    const { points } = series;
    const first = action.action === "scroll" ? Math.min(0, points[0]!.atMs) : points[0]!.atMs;
    const duration = Math.max(1, points.at(-1)!.atMs - first);
    const x = (ms: number) => 24 + ((ms - first) / duration) * 592;
    const line = (
      top: number,
      label: string,
      get: (p: (typeof points)[number]) => number | null,
    ) => {
      const values = points.map(get).filter((value): value is number => value !== null);
      const min = Math.min(...values);
      const max = Math.max(...values);
      const plot = points
        .map((p) => {
          const value = get(p);
          return value === null
            ? ""
            : `${x(p.atMs)},${top + 54 - ((value - min) / (max - min || 1)) * 35}`;
        })
        .join(" ");
      return (
        text(24, top + 10, `${label}: ${min.toFixed(1)} to ${max.toFixed(1)}`) +
        `<polyline points="${plot}" stroke="#81d3ca" stroke-width="2" fill="none"/>`
      );
    };
    const release =
      series.release === null
        ? ""
        : `<line x1="${x(series.release)}" x2="${x(series.release)}" y1="22" y2="140" stroke="#ddac79" stroke-dasharray="3 3"/>`;
    await store(
      "curve.png",
      await sharp(
        svg(
          640,
          169,
          '<rect width="640" height="169" fill="#24282a"/>' +
            text(24, 16, series.title) +
            release +
            line(28, series.position, (p) => p.value) +
            line(86, series.speed, (p) => p.speed) +
            text(
              24,
              155,
              `${first.toFixed(0)} to ${Math.round(first + duration)} ms${release ? " · dashed = release" : action.activation === "pointerup" ? " from release" : " from input"}`,
            ),
        ),
      )
        .png()
        .toBuffer(),
    );
  }
  const response = action.firstVisual;
  const from = action.activation === "pointerup" ? "release" : (action.activation ?? "input");
  const narration = [
    response
      ? `first visible change after ${from}: ${response.observedIntervalMs.join("–")} ms${response.status === "too coarse" ? " (too coarse for a latency estimate)" : ""}`
      : `no onset interval resolved after ${from}`,
    ...(action.action === "tap"
      ? [
          action.firstTargetVisual
            ? "local change also sampled before release"
            : "no local change resolved in the quick-press window",
        ]
      : []),
    action.finalSettledMs === null
      ? "final settle not established"
      : `last change before final quiet at ${action.finalSettledMs} ms from input start`,
    late.length ? `late change at ${late[0]!.atMs} ms` : "no late change detected in window",
    action.scroll.input
      ? `${action.scroll.input}: ${action.scroll.changedFrames} moving samples, ${action.scroll.momentumFrames} more than 34 ms after touch release`
      : track?.quality === "sampled"
        ? `renderer trajectory (${track.label}): ${track.changedIntervals} moving intervals, max ${track.maxGapMs?.toFixed(1)} ms between moving samples`
        : "too coarse or no finite moving track; do not infer an easing curve",
    `${action.layoutShifts.length} reported layout shift(s); ${action.longTasks.length} renderer long task(s)`,
  ].join("; ");
  return narration;
}

async function strips(
  name: string,
  ids: readonly number[],
  size: { width: number; height: number },
  make: (id: number) => Promise<{ picture: Buffer; caption: string }>,
  store: (name: string, image: Buffer) => Promise<void>,
) {
  const cols = 3,
    rows = 3,
    perPage = cols * rows;
  const width = size.width * cols,
    row = size.height + 20;
  for (let i = 0; i < ids.length; i += perPage) {
    const slice = ids.slice(i, i + perPage);
    const layers: OverlayOptions[] = [];
    const captions: string[] = [];
    for (const [j, id] of slice.entries()) {
      const left = (j % cols) * size.width;
      const top = Math.floor(j / cols) * row;
      const { picture, caption } = await make(id);
      layers.push({ input: picture, left, top });
      captions.push(text(left + 5, top + size.height + 15, caption));
    }
    const height = Math.ceil(slice.length / cols) * row;
    layers.push({ input: svg(width, height, captions.join("")), left: 0, top: 0 });
    await store(
      `${name}-${i / perPage + 1}.png`,
      await sharp({
        create: { width, height, channels: 3, background: "#24282a" },
      })
        .composite(layers)
        .png()
        .toBuffer(),
    );
  }
}
