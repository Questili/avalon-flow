// oxlint-disable effecttsgo/node-builtin-import -- pdf.js loads its fonts and decoders from files beside its package, and rendering runs in a capped worker process.
// oxlint-disable-next-line typescript/triple-slash-reference -- pdf.js ships no types for its worker module.
/// <reference path="../../work/statements/pdfjsWorker.d.ts" />
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeV8 from "node:v8";

import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";

import { runCapped } from "../../runCapped.ts";

const requireExternal = NodeModule.createRequire(import.meta.url);

// In a bundle import.meta.url is a chunk beside bin.mjs; development and tests use the source.
const entry = NodeURL.fileURLToPath(
  new URL(import.meta.url.endsWith(".ts") ? "../../../bin.ts" : "./bin.mjs", import.meta.url),
);

/**
 * What an Avalon turn takes of its PDFs as page images, on every provider. A page is ~1-2k tokens;
 * Claude's adapter carries at most 28 MB of base64 a request, which 20 MB of JPEGs fits.
 */
export const PDF_PAGE_IMAGES = {
  /** Across all of a turn's PDFs, first attached first. */
  pagesPerTurn: 50,
  /** Claude's vision downsizes past this long edge: ~140 dpi on a letter page. */
  longEdge: 1568,
  jpegQuality: 80,
  /** Encoded bytes across a turn's page images. */
  bytesPerTurn: 20 * 1024 * 1024,
  /** One decoded picture inside a page; a 600 dpi A4 scan is ~35M. */
  imagePixels: 40_000_000,
  /** Hard wall-clock cap per PDF so a pathological file cannot hang a turn or the server thread. */
  renderTimeoutMs: 30_000,
  /** Resident memory cap for the page drawer child; 600 dpi A4 scans peak under 900 MB. */
  residentMb: 1024,
};

const MAX_WORKER_STDOUT_BYTES = PDF_PAGE_IMAGES.bytesPerTurn + 2 * 1024 * 1024;

export type PageBudget = { pages: number; bytes: number };
export type RenderedPages = {
  readonly pageCount: number;
  /** The first pages as JPEGs, as many as the budget held. */
  readonly images: ReadonlyArray<Uint8Array>;
};
export type RenderPdfPagesOptions = {
  readonly timeoutMs?: number;
  readonly maxResidentKib?: number;
};

export type PdfPageWorkerOutcome =
  | {
      readonly ok: true;
      readonly pageCount: number;
      readonly images: ReadonlyArray<Uint8Array>;
      readonly remainingPages: number;
      readonly remainingBytes: number;
    }
  | { readonly ok: false };

/** pdf.js's own font and decoder files; without them a PDF with unembedded fonts draws no text. */
const assetUrls = () => {
  try {
    const root = NodePath.dirname(requireExternal.resolve("pdfjs-dist/package.json"));
    return {
      standardFontDataUrl: `${root}/standard_fonts/`,
      cMapUrl: `${root}/cmaps/`,
      wasmUrl: `${root}/wasm/`,
    };
  } catch {
    return {};
  }
};

export const openPdfPageDocument = async (bytes: Uint8Array) => {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // pdf.js runs its worker in this thread, from this global; bundled, its own path to it is gone.
  Reflect.set(globalThis, "pdfjsWorker", await import("pdfjs-dist/legacy/build/pdf.worker.mjs"));
  return pdfjs.getDocument({
    // pdf.js takes ownership of the buffer it is given, so it reads a copy.
    data: new Uint8Array(bytes),
    ...assetUrls(),
    verbosity: pdfjs.VerbosityLevel.ERRORS,
    useSystemFonts: false,
    disableFontFace: true,
    enableXfa: false,
    stopAtErrors: false,
    useWorkerFetch: false,
    disableAutoFetch: true,
    disableStream: true,
    disableRange: true,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    maxImageSize: PDF_PAGE_IMAGES.imagePixels,
  });
};

/**
 * A PDF's first pages as JPEGs within `budget`, which it spends. Runs in a capped worker process
 * with timeout and fiber-interruption cleanup; returns undefined when the PDF can't be drawn.
 */
export const renderPdfPages = Effect.fn("AvalonTurnContent.renderPdfPages")(function* (
  bytes: Uint8Array,
  budget: PageBudget,
  options?: RenderPdfPagesOptions,
) {
  if (budget.pages <= 0 || budget.bytes <= 0) return undefined;
  const timeoutMs = options?.timeoutMs ?? PDF_PAGE_IMAGES.renderTimeoutMs;
  if (timeoutMs <= 0) return undefined;
  const executable = yield* HostProcess.ExecutablePath;
  const isExecutable = yield* HostProcess.IsExecutable;
  const environment = yield* HostProcess.Environment;
  // oxlint-disable-next-line effecttsgo/global-json-in-effect -- The worker argument only contains numeric page and byte limits.
  const request = JSON.stringify({ pages: budget.pages, bytes: budget.bytes });
  const args = [...(isExecutable ? [] : [entry]), "__avalon-pdf-pages", request];
  const run = yield* runCapped({
    command: executable,
    args,
    env: {
      PATH: environment.PATH,
      SystemRoot: environment.SystemRoot,
      windir: environment.windir,
      ELECTRON_RUN_AS_NODE: "1",
      // pdf.js loads a native canvas whose Tokio pool otherwise grows with the machine.
      TOKIO_WORKER_THREADS: "2",
    },
    stdin: bytes,
    timeoutMs,
    deadlineWinsUntilClose: true,
    maxStdout: MAX_WORKER_STDOUT_BYTES,
    maxStderr: 0,
    maxResidentKib: options?.maxResidentKib ?? PDF_PAGE_IMAGES.residentMb * 1024,
  });
  if (run._tag !== "exited" || run.code !== 0) return undefined;
  const outcome = yield* Effect.try({
    try: () => NodeV8.deserialize(run.stdout) as PdfPageWorkerOutcome,
    catch: () => ({ ok: false }) as const,
  }).pipe(Effect.catch(Effect.succeed));
  if (!outcome || !outcome.ok) return undefined;
  budget.pages = outcome.remainingPages;
  budget.bytes = outcome.remainingBytes;
  return {
    pageCount: outcome.pageCount,
    images: outcome.images.map((image) => new Uint8Array(image)),
  } satisfies RenderedPages;
});
