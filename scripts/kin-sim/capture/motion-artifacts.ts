// @effect-diagnostics nodeBuiltinImport:off -- writes review packets.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import { writeJson } from "./manifest.ts";
import { diff, motionNumbers, thumbnail, type Frame } from "./motion-analysis.ts";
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
  held: { jpg: Buffer; before: number; after: number } | undefined,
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
  if (held) await store("touch-down.jpg", held.jpg);
  else await copy("touch-down.jpg", action.downFrame);
  await copy("first-response.jpg", action.firstVisual?.frame);
  await copy("settled.jpg", action.finalSettledFrame);
  const late = action.lateChanges;
  if (late.length) {
    await copy("before-late-change.jpg", late[0]!.frame - 1);
    await copy("late-change.jpg", late[0]!.frame);
  }
  const first500 = action.changes.filter(({ atMs }) => atMs <= 500);
  const { box, x, y } = action;
  const baseline = jpgs[action.baseline];
  if (baseline && x !== undefined && y !== undefined) {
    const dims = await sharp(baseline).metadata();
    const width = Math.min(dims.width, 260);
    const height = Math.min(dims.height, 110);
    const left = Math.max(
      0,
      Math.min(dims.width - width, Math.round((x / viewport.width) * dims.width - width / 2)),
    );
    const top = Math.max(
      0,
      Math.min(dims.height - height, Math.round((y / viewport.height) * dims.height - height / 2)),
    );
    await store(
      "target-before.png",
      await sharp(baseline).extract({ left, top, width, height }).png().toBuffer(),
    );
    const region = { left, top, width, height };
    const drawCrop = (id: number) => sharp(jpgs[id]!).extract(region).png().toBuffer();
    if (held)
      await store("target-down.png", await sharp(held.jpg).extract(region).png().toBuffer());
    else if (action.downFrame !== null)
      await store("target-down.png", await drawCrop(action.downFrame));
    const slices = [action.baseline, ...first500.map(({ id }) => id)];
    await strips(
      "target-frames",
      slices,
      { width, height },
      async (id) => ({
        picture: await drawCrop(id),
        caption: `${Math.round(frames[id]!.at - action.at)} ms`,
      }),
      store,
    );
  }
  const maxWidth = Math.min(viewport.width, 480);
  const tile = {
    width: maxWidth,
    height: Math.round((maxWidth * viewport.height) / viewport.width),
  };
  await strips(
    "frame-diffs",
    [action.baseline, ...first500.map(({ id }) => id)].filter((id) => id >= 0),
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
  if (action.scroll.samples.length > 1) {
    const samples = action.scroll.samples;
    const min = Math.min(...samples.map(({ y }) => y));
    const range = Math.max(1, Math.max(...samples.map(({ y }) => y)) - min);
    const duration = Math.max(1, samples.at(-1)!.atMs);
    const line = samples
      .map(({ atMs, y }) => `${24 + (atMs / duration) * 592},${108 - ((y - min) / range) * 68}`)
      .join(" ");
    await store(
      "scroll.png",
      await sharp(
        svg(
          640,
          145,
          `<rect width="640" height="145" fill="#24282a"/>${text(24, 22, "Vertical scroll offset (CSS px)")}` +
            `<polyline points="${line}" stroke="#81d3ca" stroke-width="2" fill="none"/>` +
            text(
              24,
              132,
              `0–${Math.round(duration)} ms · offset range ${min.toFixed(0)}–${(min + range).toFixed(0)} px`,
            ),
        ),
      )
        .png()
        .toBuffer(),
    );
  }
  const response = action.firstVisual;
  const target = action.firstTargetVisual;
  const narration = [
    response
      ? `first changed sample at ${response.rawMs} ms (onset window ${response.observedIntervalMs.join("–")} ms)`
      : action.latencyStatus,
    target
      ? `target region changed at ${target.correctedMs} ms`
      : "target-local response not resolved",
    action.upMs === null ? "no pointer-up observed" : `released at ${action.upMs} ms`,
    action.finalSettledMs === null
      ? "final settle not established"
      : `last change before final quiet at ${action.finalSettledMs} ms`,
    late.length ? `late change at ${late[0]!.atMs} ms` : "no late change detected in window",
  ].join("; ");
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
    heldFrame: held
      ? {
          source: "Explicit screenshot while held; excluded from onset metrics",
          windowMs: [held.before - action.at, held.after - action.at],
          screenshotProbeMs: held.after - held.before,
        }
      : null,
    frameTiming: { dropped: timing.dropped, alignmentErrorMs: timing.alignmentErrorMs },
    diffBoxUnits: `${thumbnail.width} × ${thumbnail.height} analysis raster`,
    targetBoxCssPx: box,
    note: "Screencast samples pixels, not every physical display frame. Pixel attribution is a candidate, not proof of application state. Held probes deliberately delay release; an absent touch-down image means no sampled frame fell between down and up.",
  });
  return NodePath.basename(dir);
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
