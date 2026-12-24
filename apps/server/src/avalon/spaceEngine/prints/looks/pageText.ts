// pageText.ts: the words of a PDF somebody can see, read back from the PDF itself.
import * as NodeModule from "node:module";

import { openPdfPageDocument } from "../../../lead/turn/pdfPageImages.ts";

const requireExternal = NodeModule.createRequire(import.meta.url);

/** One run of words, and whether whatever comes next is apart from it. */
export type PageRun = { readonly text: string; readonly apart: boolean };
export type PageText = ReadonlyArray<ReadonlyArray<PageRun>>;

/** Smaller than this is no way to read it. In points. */
const LEAST_SIZE = 4;
/** The least a letter differs from what is behind it, of 255: a pale stamp still does. */
const LEAST_CONTRAST = 12;

/** What draws a page to look at its colours. Undefined where this computer has none. */
const canvasHere = (): typeof import("@napi-rs/canvas") | undefined => {
  try {
    return requireExternal("@napi-rs/canvas");
  } catch {
    return undefined;
  }
};

/** Words too small to read, off the page, or in the colour of what is behind them aren't on it. */
export const readPdfText = async (bytes: Uint8Array): Promise<PageText> => {
  const canvas = canvasHere();
  const task = await openPdfPageDocument(bytes);
  try {
    const document = await task.promise;
    const pages: Array<ReadonlyArray<PageRun>> = [];
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const viewport = page.getViewport({ scale: 1 });
      const width = Math.ceil(viewport.width);
      const height = Math.ceil(viewport.height);
      let drawn: Uint8ClampedArray | undefined;
      if (canvas !== undefined) {
        const sheet = canvas.createCanvas(width, height);
        const context = sheet.getContext("2d");
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, width, height);
        const target = { canvas: sheet, canvasContext: context, viewport };
        await page.render(target as unknown as Parameters<typeof page.render>[0]).promise;
        drawn = context.getImageData(0, 0, width, height).data;
      }
      /** Whether anything shows in the box a run's words stand in. */
      const shows = (transform: ReadonlyArray<number>, long: number, size: number) => {
        const [a = 1, b = 0, , , x = 0, y = 0] = transform;
        const scale = Math.hypot(a, b) || 1;
        const along = [a / scale, b / scale] as const;
        const least = [255, 255, 255];
        const most = [0, 0, 0];
        let inside = 0;
        const steps = Math.max(1, Math.min(400, Math.ceil(long)));
        for (let s = 0; s <= steps; s += 1)
          for (let up = 0; up <= size * 0.8; up += 1) {
            const at = (long * s) / steps;
            const px = Math.round(x + along[0] * at - along[1] * up);
            const py = Math.round(height - (y + along[1] * at + along[0] * up));
            if (px < 0 || py < 0 || px >= width || py >= height) continue;
            inside += 1;
            if (drawn === undefined) continue;
            for (let c = 0; c < 3; c += 1) {
              const value = drawn[(py * width + px) * 4 + c]!;
              least[c] = Math.min(least[c]!, value);
              most[c] = Math.max(most[c]!, value);
            }
          }
        if (inside === 0) return false;
        return drawn === undefined || most.some((value, c) => value - least[c]! >= LEAST_CONTRAST);
      };
      const { items } = await page.getTextContent();
      const runs: Array<PageRun> = [];
      const apart = () => {
        const last = runs.at(-1);
        if (last !== undefined) runs[runs.length - 1] = { ...last, apart: true };
      };
      for (const item of items) {
        if (!("str" in item)) continue;
        if (item.str.trim() === "") {
          if (item.str !== "" || item.hasEOL) apart();
          continue;
        }
        const size = Math.hypot(item.transform[2], item.transform[3]);
        if (size >= LEAST_SIZE && shows(item.transform, item.width, size))
          runs.push({ text: item.str, apart: item.hasEOL });
        else apart();
      }
      pages.push(runs);
      page.cleanup();
    }
    return pages;
  } finally {
    await task.destroy();
  }
};
