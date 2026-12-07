import sharp from "sharp";
import type { Target } from "./journal.ts";
import type { Point } from "./protocol.ts";

export async function frameChange(a: Buffer, b: Buffer, point: Point | null) {
  if (a.equals(b)) return { all: 0, outside: 0 };
  const [first, second] = await Promise.all(
    [a, b].map((png) => sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })),
  );
  const { width, height } = first!.info;
  if (width !== second!.info.width || height !== second!.info.height) return { all: 1, outside: 1 };
  let pixels = 0;
  let outside = 0;
  let eligible = width * height;
  for (let y = 0; y < height; y++) {
    const radius = point ? Math.sqrt(40 ** 2 - (y - point.y) ** 2) : NaN;
    const min = point ? Math.max(0, Math.ceil(point.x - radius)) : NaN;
    const max = point ? Math.min(width - 1, Math.floor(point.x + radius)) : NaN;
    if (min <= max) eligible -= max - min + 1;
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      if (first!.data.readUInt32LE(offset) === second!.data.readUInt32LE(offset)) continue;
      pixels++;
      if (!(x >= min && x <= max)) outside++;
    }
  }
  return { all: pixels / (width * height), outside: eligible ? outside / eligible : 0 };
}

export const isControl = (target: Target) =>
  /^(button|link|textbox|searchbox|combobox|checkbox|radio|switch|slider|spinbutton|menuitem(?:checkbox|radio)?)$/.test(
    target.role ?? "",
  ) || /^(a|button|input|select|textarea|summary)$/.test(target.tag);

export const sameControlState = (a: Target, b: Target | null) =>
  b !== null &&
  a.role === b.role &&
  a.name === b.name &&
  a.tag === b.tag &&
  a.testId === b.testId &&
  a.state === b.state;
