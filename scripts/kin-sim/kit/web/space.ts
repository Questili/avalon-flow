import type { Rect } from "./types.local.ts";

export const area = (r: Rect) => r.width * r.height;
export const right = (r: Rect) => r.x + r.width;
export const bottom = (r: Rect) => r.y + r.height;
export const round = (n: number) => Math.round(n * 100) / 100;

export function emptySpace(view: Rect, content: ReadonlyArray<Rect>) {
  const width = Math.ceil(view.width);
  const height = Math.ceil(view.height);
  const occupied = new Uint8Array(width * height);
  function reserve(rect: Rect) {
    const x0 = Math.max(0, Math.floor(rect.x));
    const x1 = Math.min(width, Math.ceil(right(rect)));
    const y0 = Math.max(0, Math.floor(rect.y));
    const y1 = Math.min(height, Math.ceil(bottom(rect)));
    if (x0 >= x1 || y0 >= y1) return;
    for (let y = y0; y < y1; y++) occupied.fill(1, y * width + x0, y * width + x1);
  }
  for (const r of content) reserve(r);
  const pixels = area(view);
  const usedArea = occupied.reduce((sum, cell) => sum + cell, 0);
  function largest() {
    const heights = new Int32Array(width);
    const stack = new Int32Array(width);
    let best: Rect = { x: 0, y: 0, width: 0, height: 0 };
    for (let y = 0; y < height; y++) {
      let top = -1;
      for (let x = 0; x <= width; x++) {
        const bar = x === width ? 0 : occupied[y * width + x] === 1 ? 0 : heights[x]! + 1;
        if (x < width) heights[x] = bar;
        while (top >= 0 && heights[stack[top]!]! > bar) {
          const h = heights[stack[top--]!]!;
          const left = top < 0 ? 0 : stack[top]! + 1;
          const w = x - left;
          if (w * h > area(best)) best = { x: left, y: y + 1 - h, width: w, height: h };
        }
        if (x < width) stack[++top] = x;
      }
    }
    return best;
  }
  const rectangles = [];
  for (let i = 0; i < 3; i++) {
    const rect = largest();
    if (area(rect) === 0) break;
    rectangles.push({
      rect,
      area: area(rect),
      viewportShare: round((area(rect) / pixels) * 100) / 100,
    });
    reserve(rect);
  }
  return { usedArea, viewportUsedShare: round((usedArea / pixels) * 100) / 100, rectangles };
}
