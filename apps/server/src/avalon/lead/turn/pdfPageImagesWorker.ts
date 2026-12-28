import * as NodeBuffer from "node:buffer";
import * as NodeModule from "node:module";
import * as NodeV8 from "node:v8";

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { inflatedTooFar } from "../../work/statements/pdfStreamLimits.ts";
import {
  openPdfPageDocument,
  PDF_PAGE_IMAGES,
  type PdfPageWorkerOutcome,
} from "./pdfPageImages.ts";

const { createCanvas } = NodeModule.createRequire(import.meta.url)(
  "@napi-rs/canvas",
) as typeof import("@napi-rs/canvas");

const decodeBudget = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      pages: Schema.Number,
      bytes: Schema.Number,
    }),
  ),
);

const writeStdout = (payload: Uint8Array) =>
  new Promise<void>((resolve, reject) => {
    process.stdout.write(payload, (error) => (error ? reject(error) : resolve()));
  });

const renderPages = async (
  bytes: Uint8Array,
  budget: { readonly pages: number; readonly bytes: number },
): Promise<PdfPageWorkerOutcome> => {
  if (
    !Number.isInteger(budget.pages) ||
    budget.pages <= 0 ||
    !Number.isFinite(budget.bytes) ||
    budget.bytes <= 0 ||
    inflatedTooFar(bytes) !== undefined
  ) {
    return { ok: false };
  }
  const task = await openPdfPageDocument(bytes);
  try {
    const document = await task.promise;
    const images: Array<Uint8Array> = [];
    let pages = budget.pages;
    let bytesLeft = budget.bytes;
    for (let number = 1; number <= document.numPages && pages > 0; number += 1) {
      const page = await document.getPage(number);
      const natural = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({
        scale: PDF_PAGE_IMAGES.longEdge / Math.max(natural.width, natural.height),
      });
      const width = Math.max(1, Math.ceil(viewport.width));
      const height = Math.max(1, Math.ceil(viewport.height));
      const sheet = createCanvas(width, height);
      try {
        const context = sheet.getContext("2d");
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, sheet.width, sheet.height);
        await page.render({
          canvas: sheet,
          canvasContext: context,
          viewport,
        } as unknown as Parameters<typeof page.render>[0]).promise;
        page.cleanup();
        const jpeg = await sheet.encode("jpeg", PDF_PAGE_IMAGES.jpegQuality);
        if (jpeg.byteLength > bytesLeft) break;
        pages -= 1;
        bytesLeft -= jpeg.byteLength;
        images.push(jpeg);
      } finally {
        sheet.width = 1;
      }
    }
    return {
      ok: true,
      pageCount: document.numPages,
      images,
      remainingPages: pages,
      remainingBytes: bytesLeft,
    };
  } finally {
    await task.destroy();
  }
};

export const runPdfPageImagesWorker = async (request: string) => {
  // The result pipe belongs to the worker protocol. pdf.js can print to the console.
  console.log = () => undefined;
  console.info = () => undefined;
  console.warn = () => undefined;
  console.debug = () => undefined;
  let outcome: PdfPageWorkerOutcome;
  try {
    const budget = Option.getOrUndefined(decodeBudget(request));
    if (budget === undefined) {
      outcome = { ok: false };
    } else {
      const chunks: Array<NodeBuffer.Buffer> = [];
      for await (const chunk of process.stdin) chunks.push(chunk as NodeBuffer.Buffer);
      const bytes = NodeBuffer.Buffer.concat(chunks);
      outcome = await renderPages(bytes, budget);
    }
  } catch {
    outcome = { ok: false };
  }
  await writeStdout(NodeV8.serialize(outcome));
};
