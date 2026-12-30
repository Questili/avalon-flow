import * as NodeBuffer from "node:buffer";
import * as NodeModule from "node:module";
import * as NodeV8 from "node:v8";

import { AVALON_ATTACHMENT_TILE_EDGE } from "@t3tools/contracts/avalonChat";
import { PROVIDER_SEND_TURN_MAX_IMAGE_BYTES } from "@t3tools/contracts/chatAttachment";
import type { Canvas, Image } from "@napi-rs/canvas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { IMAGE_ATTACHMENT_MAX_EDGE, readImageDimensions } from "@t3tools/shared/imageDimensions";
import { BILL_PHOTO_MAX_PIXELS } from "@t3tools/shared/avalonBillPhotoSize";

import { openPdfPageDocument, PDF_PAGE_IMAGES } from "../lead/turn/pdfPageImages.ts";
import {
  BILL_CUTTER_OUTPUT_BYTES,
  BILL_MODEL_IMAGE_BYTES,
  CHAT_MODEL_IMAGE_BYTES,
  MAX_BILL_BOXES,
  TILE_MAX_PIXELS,
  refuseBillPage,
  BILL_GRID,
  paddedBillBox,
  validBillBox,
  type BillBox,
  type BillPage,
  type BillPageOutcome,
} from "./billCutterProtocol.ts";
import { inflatedTooFar } from "../work/statements/pdfStreamLimits.ts";

const { createCanvas, loadImage } = NodeModule.createRequire(import.meta.url)(
  "@napi-rs/canvas",
) as typeof import("@napi-rs/canvas");

const Boxes = Schema.Array(
  Schema.Tuple([Schema.Number, Schema.Number, Schema.Number, Schema.Number]),
);
const decodeBillPage = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({
        kind: Schema.Literal("photo"),
        preview: Schema.optionalKey(Schema.Literals(["chat", "tile"])),
        boxes: Boxes,
      }),
      Schema.Struct({ kind: Schema.Literal("pdf"), page: Schema.Number, boxes: Boxes }),
    ]),
  ),
);

const PDF_PIXELS = 12_000_000;
const PDF_SCALE = 300 / 72;
const PDF_CROP_LONG_EDGE = 2500;
const CROP_QUALITY = 85;
const HEIC_BRANDS = /^(heic|heix|hevc|hevx|heim|heis|hevm|hevs)$/;

const isHeic = (bytes: NodeBuffer.Buffer) => {
  if (bytes.length < 16 || bytes.toString("ascii", 4, 8) !== "ftyp") return false;
  if (HEIC_BRANDS.test(bytes.toString("ascii", 8, 12))) return true;
  const end = Math.min(bytes.length, bytes.readUInt32BE(0));
  for (let offset = 16; offset + 4 <= end; offset += 4) {
    if (HEIC_BRANDS.test(bytes.toString("ascii", offset, offset + 4))) return true;
  }
  return false;
};

const makeJpeg = async (
  source: Canvas | Image,
  left: number,
  top: number,
  width: number,
  height: number,
  maxEdge: number,
  quality: number,
  maxBytes?: number,
) => {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const sheet = createCanvas(
    Math.max(1, Math.round(width * scale)),
    Math.max(1, Math.round(height * scale)),
  );
  const context = sheet.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, sheet.width, sheet.height);
  context.drawImage(source, left, top, width, height, 0, 0, sheet.width, sheet.height);
  try {
    const jpeg = await sheet.encode("jpeg", quality);
    if (maxBytes === undefined || jpeg.byteLength <= maxBytes) return jpeg;
    for (const retryQuality of [65, 45]) {
      const smaller = await sheet.encode("jpeg", retryQuality);
      if (smaller.byteLength <= maxBytes) return smaller;
    }
    throw new Error("JPEG exceeds image byte limit");
  } finally {
    // Drop the native canvas surface now rather than leaving nine full-size crops for GC.
    sheet.width = 1;
  }
};

const cut = async (
  source: Canvas | Image,
  boxes: ReadonlyArray<BillBox>,
  pdfCropLongEdge?: number,
  previewKind?: "chat",
): Promise<BillPageOutcome> => {
  const { width, height } = source;
  const photo = pdfCropLongEdge === undefined;
  const maxEdge = pdfCropLongEdge ?? Math.max(width, height);
  const crops: Array<Uint8Array> = [];
  let bytes = 0;
  for (const box of boxes) {
    const [x, y, w, h] = paddedBillBox(box);
    const left = Math.floor((x * width) / BILL_GRID);
    const top = Math.floor((y * height) / BILL_GRID);
    const right = Math.ceil(((x + w) * width) / BILL_GRID);
    const bottom = Math.ceil(((y + h) * height) / BILL_GRID);
    const crop = await makeJpeg(
      source,
      left,
      top,
      right - left,
      bottom - top,
      maxEdge,
      CROP_QUALITY,
      photo ? PROVIDER_SEND_TURN_MAX_IMAGE_BYTES : undefined,
    );
    bytes += crop.byteLength;
    if (photo && bytes > BILL_CUTTER_OUTPUT_BYTES) return refuseBillPage("damaged");
    crops.push(crop);
  }
  const preview =
    photo && boxes.length === 0
      ? await makeJpeg(
          source,
          0,
          0,
          width,
          height,
          previewKind === "chat" ? PDF_PAGE_IMAGES.longEdge : IMAGE_ATTACHMENT_MAX_EDGE,
          PDF_PAGE_IMAGES.jpegQuality,
          previewKind === "chat" ? CHAT_MODEL_IMAGE_BYTES : BILL_MODEL_IMAGE_BYTES,
        )
      : undefined;
  return {
    _tag: "cut",
    frame: { width, height },
    crops,
    ...(preview === undefined ? {} : { preview }),
  };
};

const tileFormat = (bytes: NodeBuffer.Buffer) => {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true;
  if (bytes.length < 33 || bytes.readBigUInt64BE(0) !== 0x89504e470d0a1a0an) return false;
  // Animated PNG declares its frames before the first IDAT. Keep its original.
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    if (length > bytes.length - offset - 12) return false;
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    if (type === "acTL") return false;
    if (type === "IDAT") return true;
    offset += length + 12;
  }
  return false;
};

const makeTile = async (photo: Image): Promise<BillPageOutcome> => {
  const { width, height } = photo;
  const scale = AVALON_ATTACHMENT_TILE_EDGE / Math.max(width, height);
  if (scale >= 1) return refuseBillPage("damaged");
  const sheet = createCanvas(
    Math.max(1, Math.round(width * scale)),
    Math.max(1, Math.round(height * scale)),
  );
  try {
    sheet.getContext("2d").drawImage(photo, 0, 0, sheet.width, sheet.height);
    return {
      _tag: "cut",
      frame: { width, height },
      crops: [],
      preview: await sheet.encode("webp", 75),
    };
  } finally {
    sheet.width = 1;
  }
};

// Returns 1..8 only when tag 0x0112 is explicitly present in an Exif APP1 segment.
const exifApp1Orientation = (bytes: NodeBuffer.Buffer, start: number, end: number) => {
  const tiff = start + 10;
  if (end - tiff < 8) return undefined;
  const littleEndian = bytes[tiff] === 0x49 && bytes[tiff + 1] === 0x49;
  if (!littleEndian && !(bytes[tiff] === 0x4d && bytes[tiff + 1] === 0x4d)) return undefined;
  const ifd = tiff + (littleEndian ? bytes.readUInt32LE(tiff + 4) : bytes.readUInt32BE(tiff + 4));
  if (ifd + 2 > end) return undefined;
  const entries = littleEndian ? bytes.readUInt16LE(ifd) : bytes.readUInt16BE(ifd);
  for (let i = 0; i < entries; i += 1) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > end) return undefined;
    const tag = littleEndian ? bytes.readUInt16LE(entry) : bytes.readUInt16BE(entry);
    if (tag === 0x0112) {
      const value = littleEndian ? bytes.readUInt16LE(entry + 8) : bytes.readUInt16BE(entry + 8);
      return value >= 1 && value <= 8 ? value : undefined;
    }
  }
  return undefined;
};

// Skia reads only the first Exif APP1 segment; drop earlier orientation-less Exif APP1 segments
// when a later Exif APP1 carries an explicit orientation so decode matches readImageDimensions.
const normalizeLeadingExifForDecode = (bytes: NodeBuffer.Buffer): NodeBuffer.Buffer => {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
  const drop: Array<readonly [number, number]> = [];
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1]!;
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    const length = bytes.readUInt16BE(offset + 2);
    if (length < 2 || offset + 2 + length > bytes.length) break;
    if (
      marker === 0xe1 &&
      length >= 8 &&
      bytes.toString("ascii", offset + 4, offset + 8) === "Exif"
    ) {
      const orientation = exifApp1Orientation(bytes, offset, offset + 2 + length);
      if (orientation !== undefined) {
        if (orientation === 1 || drop.length === 0) return bytes;
        const parts: Array<NodeBuffer.Buffer> = [];
        let cursor = 0;
        for (const [start, end] of drop) {
          parts.push(bytes.subarray(cursor, start));
          cursor = end;
        }
        parts.push(bytes.subarray(cursor));
        return NodeBuffer.Buffer.concat(parts);
      }
      drop.push([offset, offset + 2 + length]);
    }
    offset += 2 + length;
  }
  return bytes;
};

const cutPhoto = async (bytes: NodeBuffer.Buffer, page: Extract<BillPage, { kind: "photo" }>) => {
  if (isHeic(bytes)) return refuseBillPage("heic");
  const dimensions = readImageDimensions(bytes);
  if (dimensions === null) return refuseBillPage("damaged");
  const tile = page.preview === "tile";
  if (
    tile &&
    (!tileFormat(bytes) ||
      Math.max(dimensions.width, dimensions.height) <= AVALON_ATTACHMENT_TILE_EDGE)
  )
    return refuseBillPage("damaged");
  const maxPixels = tile ? TILE_MAX_PIXELS : BILL_PHOTO_MAX_PIXELS;
  if (dimensions.width * dimensions.height > maxPixels) return refuseBillPage("photo_pixels");

  // Canvas applies JPEG EXIF during decode, so both outputs can sample the same bitmap directly.
  const photo = await loadImage(normalizeLeadingExifForDecode(bytes));
  if (photo.width * photo.height > maxPixels) return refuseBillPage("photo_pixels");
  return page.preview === "tile"
    ? makeTile(photo)
    : cut(photo, page.boxes, undefined, page.preview);
};

const cutPdf = async (bytes: Uint8Array, input: Extract<BillPage, { kind: "pdf" }>) => {
  if (!Number.isInteger(input.page) || input.page < 1 || inflatedTooFar(bytes) !== undefined)
    return refuseBillPage("damaged");
  const task = await openPdfPageDocument(bytes);
  try {
    const document = await task.promise;
    if (document.numPages > PDF_PAGE_IMAGES.pagesPerTurn) return refuseBillPage("pdf_pages");
    if (input.page > document.numPages) return refuseBillPage("damaged");
    const page = await document.getPage(input.page);
    const natural = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({
      scale: Math.min(PDF_SCALE, Math.sqrt(PDF_PIXELS / (natural.width * natural.height))),
    });
    const width = Math.floor(viewport.width);
    const height = Math.floor(viewport.height);
    if (width < 1 || height < 1) return refuseBillPage("damaged");
    const sheet = createCanvas(width, height);
    const context = sheet.getContext("2d");
    const target = {
      canvas: sheet,
      canvasContext: context,
      viewport,
      transform: [width / viewport.width, 0, 0, height / viewport.height, 0, 0],
    };
    await page.render(target as unknown as Parameters<typeof page.render>[0]).promise;
    page.cleanup();
    return await cut(sheet, input.boxes, PDF_CROP_LONG_EDGE);
  } finally {
    await task.destroy();
  }
};

export const runBillCutterWorker = async (request: string) => {
  // The result pipe belongs to the cutter protocol. pdf.js can print to the console.
  console.log = () => undefined;
  console.info = () => undefined;
  console.warn = () => undefined;
  console.debug = () => undefined;
  let outcome: BillPageOutcome;
  try {
    const page = Option.getOrUndefined(decodeBillPage(request));
    if (page === undefined) {
      outcome = refuseBillPage("damaged");
    } else if (page.boxes.length > MAX_BILL_BOXES || !page.boxes.every(validBillBox)) {
      outcome = refuseBillPage("box");
    } else {
      const chunks: Array<NodeBuffer.Buffer> = [];
      for await (const chunk of process.stdin) chunks.push(chunk as NodeBuffer.Buffer);
      const bytes = NodeBuffer.Buffer.concat(chunks);
      outcome = page.kind === "photo" ? await cutPhoto(bytes, page) : await cutPdf(bytes, page);
    }
  } catch {
    outcome = refuseBillPage("damaged");
  }
  process.stdout.write(NodeV8.serialize({ outcome, peakKib: process.resourceUsage().maxRSS }));
};
