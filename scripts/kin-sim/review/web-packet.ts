// @effect-diagnostics nodeBuiltinImport:off -- writes offline review packets.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import sharp from "sharp";
import { diff } from "../capture/motion-analysis.ts";
import type { probePress } from "../capture/motion-input.ts";
import { writeJson } from "../capture/manifest.ts";

type Press = Awaited<ReturnType<typeof probePress>>;

export async function writePress(
  dir: string,
  { before, held, after, box, input, captureMs }: Press,
  view: { width: number; height: number },
  audit: (shot: Buffer) => Promise<void>,
) {
  const meta = await sharp(before).metadata();
  const sx = meta.width / view.width;
  const sy = meta.height / view.height;
  const width = Math.min(meta.width, Math.round((Math.min(box.width, 320) + 18) * sx));
  const height = Math.min(meta.height, Math.round((Math.min(box.height, 150) + 18) * sy));
  const left = Math.max(
    0,
    Math.min(meta.width - width, Math.round((box.x + box.width / 2) * sx - width / 2)),
  );
  const top = Math.max(
    0,
    Math.min(meta.height - height, Math.round((box.y + box.height / 2) * sy - height / 2)),
  );
  const crops = await Promise.all(
    [before, held, after].map((raster) =>
      sharp(raster).extract({ left, top, width, height }).png().toBuffer(),
    ),
  );
  const [rest, pressed] = await Promise.all(
    crops.slice(0, 2).map((crop) => sharp(crop).removeAlpha().raw().toBuffer()),
  );
  const visible = diff(rest!, pressed!, width);
  for (const [i, name] of ["before", "held", "after-cancel"].entries()) {
    const crop = crops[i]!;
    await audit(crop);
    await NodeFSP.writeFile(NodePath.join(dir, `press-${name}.png`), crop);
  }
  const result = {
    input,
    captureMs,
    target: box,
    changedPixels: visible.count,
    rgbChannelThreshold: 20,
    changedPercent: 100 * visible.fraction,
    note: "Separate replay. Trusted pointerdown reached target, and no up/cancel before held capture. After is a cancelled hold, not the quick-tap result.",
  };
  await writeJson(NodePath.join(dir, "press.json"), result);
  return result;
}

const escape = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export async function writeReviewPage(
  dir: string,
  actionDir: string,
  title: string,
  width: number,
  press: Awaited<ReturnType<typeof writePress>> | undefined,
  warning?: string,
) {
  const folder = NodePath.join(dir, actionDir);
  const files = new Set(await NodeFSP.readdir(folder));
  const figure = (file: string, caption: string) =>
    files.has(file)
      ? `<figure><img src="${actionDir}/${file}" alt="${escape(caption)}"><figcaption>${escape(caption)}</figcaption></figure>`
      : "";
  const narration = await NodeFSP.readFile(NodePath.join(folder, "narration.txt"), "utf8");
  await NodeFSP.writeFile(
    NodePath.join(dir, "index.html"),
    `<!doctype html>
  <html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escape(title)} | Motion review</title>
  <style>
    *{box-sizing:border-box}body{margin:0;background:#f7f8fa;color:#252a30;font:1rem/1.55 "Avenir Next",Arial,sans-serif}
    main{max-width:1040px;margin:auto;padding:clamp(16px,4vw,40px)}
    header{border-bottom:1px solid #d5d9df;margin-bottom:24px}h1,h2,h3,p{margin:0 0 .65em}
    h1{line-height:1.16}h2{font-size:1.2rem}a{color:#244965}section{margin:24px 0}
    .shots{display:grid;gap:12px;grid-template-columns:repeat(3,minmax(0,1fr))}
    figure{margin:0;min-width:0}img{max-width:100%;height:auto;display:block;border:1px solid #d5d9df}
    figcaption,.meta{font-size:.875rem;color:#4a525c}.details{display:flex;gap:12px;flex-wrap:wrap}
    @media(max-width:640px){.shots{grid-template-columns:1fr}}
  </style>
  <main><header><p class="meta">Avalon Flow · Owner · Light · ${width} px · Chromium</p>
  <h1>${escape(title)}</h1><p>${escape(narration)}</p></header>
  <section><h2>Quick input</h2><div class="shots">
    ${figure("before.jpg", "Before input")}
    ${figure("first-response.jpg", "First sampled visible change")}
    ${figure("settled.jpg", "Last change before quiet") || figure("last-observed.jpg", "Last sample; settle unknown")}
  </div></section>
  <section><h2>Separate press probe</h2>
  ${
    press
      ? `<p>Trusted ${press.input} down, still held for the raster at ${press.captureMs.map(Math.round).join("–")} ms.
  ${press.changedPercent.toFixed(2)}% of crop pixels changed above the comparison threshold. Inspect the crops to attribute the change.</p>`
      : `<p>${escape(warning ?? "Not applicable: this is a scroll gesture.")}</p>`
  }
  <div class="shots">
    ${figure("press-before.png", "Before")}
    ${figure("press-held.png", "Held")}
    ${figure("press-after-cancel.png", "After cancelled hold")}
  </div></section>
  <section><h2>Frame sequence</h2>${figure("frame-diffs-1.png", "Red outlines mark changed pixel bounds. Times are relative to input start.")}</section>
  <section><h2>Movement</h2>${
    figure("curve.png", "Renderer samples, not physical display presentation.") ||
    "<p>Too coarse or no finite moving track. Do not infer easing.</p>"
  }</section>
  <div class="details"><a href="provenance.json">Build and witness</a>
    <a href="${actionDir}/timeline.json">Timing and layout shifts</a>
    <a href="${actionDir}/transition-curve.json">Animation samples</a>
    <a href="${actionDir}/scroll.json">Scroll samples</a>
    <a href="${actionDir}/frame-trace.json">Chromium trace</a></div></main></html>`,
  );
}
