// @effect-diagnostics nodeBuiltinImport:off -- owns worker-visible PNGs and never prunes truth.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import sharp from "sharp";
import type { Point } from "./protocol.ts";

type Size = { readonly width: number; readonly height: number };

export async function glancePicture(png: Buffer, view: Size) {
  const width = Math.max(1, Math.round(view.width / 3));
  const height = Math.max(1, Math.round(view.height / 3));
  return {
    png: await sharp(png)
      .resize(width, height, { fit: "fill", kernel: "mks2013" })
      .blur(0.85)
      .png()
      .toBuffer(),
    imageWidth: width,
    imageHeight: height,
  };
}

export async function closerPicture(png: Buffer, view: Size, point: Point) {
  if (point.x < 0 || point.x >= view.width || point.y < 0 || point.y >= view.height)
    throw new Error("Closer-look coordinates are outside the picture");
  const width = Math.min(480, view.width);
  const height = Math.min(320, view.height);
  const left = Math.max(0, Math.min(view.width - width, Math.round(point.x - width / 2)));
  const top = Math.max(0, Math.min(view.height - height, Math.round(point.y - height / 2)));
  return {
    png: await sharp(png).extract({ left, top, width, height }).png().toBuffer(),
    imageWidth: width,
    imageHeight: height,
    origin: { x: left, y: top },
  };
}

export function workerPictures(dir: string, limit: number) {
  const visible = new Set<string>();
  return {
    async write(file: string, png: Buffer) {
      await NodeFSP.writeFile(file, png, { flag: "wx", mode: 0o600 });
      visible.add(file);
    },
    async keep(current: string | undefined) {
      if (current && visible.delete(current)) visible.add(current);
      if (!limit) return;
      while (visible.size > limit) {
        const oldest = visible.values().next().value!;
        if (NodePath.dirname(oldest) !== dir)
          throw new Error("Refusing to prune any non-worker picture");
        await NodeFSP.unlink(oldest);
        visible.delete(oldest);
      }
    },
    has: (file: string) => visible.has(file),
  };
}
