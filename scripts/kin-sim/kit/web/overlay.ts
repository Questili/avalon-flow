import sharp from "sharp";
import { bottom, right } from "./space.ts";
import type { Rect } from "./types.local.ts";

export interface Mark {
  readonly rect: Rect;
  readonly label?: string;
  readonly color: string;
  readonly dashed?: boolean;
}

const palette = ["#147d7e", "#b74a11", "#4049a1", "#985116", "#a83668", "#286039"];
export const layerColor = (index: number) => palette[index % palette.length]!;

export async function markedPng(
  shot: Buffer,
  width: number,
  height: number,
  marks: ReadonlyArray<Mark>,
  numberEvery = false,
) {
  const outlines: Array<string> = [];
  const badges: Array<string> = [];
  const used: Array<Rect> = [];
  const intersects = (a: Rect, b: Rect) =>
    a.x < right(b) && right(a) > b.x && a.y < bottom(b) && bottom(a) > b.y;
  for (const mark of marks) {
    const r = mark.rect;
    const x = Math.max(0.75, r.x);
    const y = Math.max(0.75, r.y);
    const w = Math.min(width - 0.75, right(r)) - x;
    const h = Math.min(height - 0.75, bottom(r)) - y;
    if (!(w > 0 && h > 0)) continue;
    const d = mark.dashed ? ' stroke-dasharray="4 3"' : "";
    const box =
      '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="2" fill="none"';
    outlines.push(
      box +
        ' stroke="#fff" stroke-width="3" opacity=".8"' +
        d +
        "/>" +
        box +
        ' stroke="' +
        mark.color +
        '" stroke-width="1.5"' +
        d +
        "/>",
    );
    const label = mark.label;
    if (label === undefined) continue;
    const bw = Math.max(16, label.length * 7 + 7);
    const bh = 15;
    const capX = (px: number) => Math.max(0, Math.min(width - bw, px));
    const capY = (py: number) => Math.max(0, Math.min(height - bh, py));
    const candidates = [y - bh, y, y + h, y + h - bh, y + bh, y - 2 * bh].flatMap((py) =>
      [x, x + w - bw, x + w / 2 - bw / 2, x + w].map((px) => ({
        x: capX(px),
        y: capY(py),
        width: bw,
        height: bh,
      })),
    );
    const free = (candidate: Rect) => !used.some((b) => intersects(candidate, b));
    let badge = candidates.find(free);
    if (badge === undefined && numberEvery) {
      let nearest = Infinity;
      for (let dy = 0; dy <= height - bh; dy += bh + 1) {
        for (let dx = 0; dx <= width - bw; dx += bw + 1) {
          const distance = (dx - x) ** 2 + (dy - y) ** 2;
          const candidate = { x: dx, y: dy, width: bw, height: bh };
          if (distance < nearest && free(candidate)) {
            nearest = distance;
            badge = candidate;
          }
        }
      }
      if (badge !== undefined) {
        outlines.push(
          '<path d="M' +
            x +
            "," +
            y +
            "L" +
            (badge.x + bw / 2) +
            "," +
            (badge.y + bh / 2) +
            '" stroke="' +
            mark.color +
            '" stroke-width="1.25" fill="none"/>',
        );
      }
    }
    if (badge === undefined) continue;
    used.push(badge);
    badges.push(
      '<rect x="' +
        badge.x +
        '" y="' +
        badge.y +
        '" width="' +
        bw +
        '" height="' +
        bh +
        '" rx="3" fill="' +
        mark.color +
        '" stroke="white" stroke-width=".75"/>' +
        '<text x="' +
        (badge.x + bw / 2) +
        '" y="' +
        (badge.y + 11) +
        '" font-family="Arial, sans-serif" font-size="10" font-weight="bold" fill="white" text-anchor="middle">' +
        label.replace(/[^a-zA-Z0-9]/g, "") +
        "</text>",
    );
  }
  if (outlines.length === 0) return shot;
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    width +
    '" height="' +
    height +
    '">' +
    outlines.join("") +
    badges.join("") +
    "</svg>";
  return sharp(shot)
    .composite([{ input: Buffer.from(svg) }])
    .png()
    .toBuffer();
}
