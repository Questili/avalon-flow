import type { ElementRef, Rect } from "./types.local.ts";

export function sampleHitAreas(refs: ReadonlyArray<ElementRef>) {
  const targets = refs.map((ref) => document.querySelector(ref.selector));
  const known = new Set(targets);
  const hits = new Map<number, { owner: Element | null; control: HTMLElement | null }>();
  const at = (x: number, y: number) => {
    const key = y * innerWidth + x;
    const seen = hits.get(key);
    if (seen !== undefined) return seen;
    let owner = document.elementFromPoint(x + 0.5, y + 0.5);
    let control: HTMLElement | null = null;
    while (owner !== null) {
      if (owner instanceof HTMLLabelElement) control = owner.control;
      if (known.has(owner)) break;
      owner = owner.parentElement;
    }
    const hit = { owner, control };
    hits.set(key, hit);
    return hit;
  };
  return refs.map((ref, i) => {
    const target = targets[i];
    const r = ref.rect;
    const pad = 32;
    const left = Math.max(0, Math.floor(r.x) - pad);
    const top = Math.max(0, Math.floor(r.y) - pad);
    const right = Math.min(innerWidth, Math.ceil(r.x + r.width) + pad);
    const bottom = Math.min(innerHeight, Math.ceil(r.y + r.height) + pad);
    const step = Math.max(2, Math.ceil(Math.sqrt(((right - left) * (bottom - top)) / 2500)));
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let area = 0;
    let inside = 0;
    let insideHits = 0;
    if (target != null) {
      for (let y = top; y < bottom; y += step) {
        for (let x = left; x < right; x += step) {
          const hit = at(x, y);
          const owns = hit.owner === target || hit.control === target;
          const insetX = Math.min(3, r.width / 4);
          const insetY = Math.min(3, r.height / 4);
          if (
            x >= r.x + insetX &&
            x < r.x + r.width - insetX &&
            y >= r.y + insetY &&
            y < r.y + r.height - insetY
          ) {
            inside++;
            if (owns) insideHits++;
          }
          if (owns) {
            const endX = Math.min(right, x + step);
            const endY = Math.min(bottom, y + step);
            minX = Math.min(minX, x);
            minY = Math.min(minY, y);
            maxX = Math.max(maxX, endX);
            maxY = Math.max(maxY, endY);
            area += (endX - x) * (endY - y);
          }
        }
      }
    }
    const hitRect: Rect | null =
      area === 0 ? null : { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
    return {
      hitRect,
      hitArea: area,
      step,
      interiorHitShare: inside === 0 ? null : insideHits / inside,
    };
  });
}

export type HitSample = ReturnType<typeof sampleHitAreas>[number];
