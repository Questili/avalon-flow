import type { ChatAttachment, ChatImageAttachment } from "@t3tools/contracts/chatAttachment";
import {
  IMAGE_ATTACHMENT_MAX_EDGE,
  IMAGE_DIMENSIONS_HEADER_BYTES,
  readImageDimensions,
  readJpegOrientation,
  type ImageDimensions,
} from "@t3tools/shared/imageDimensions";
import { BILL_PHOTO_MAX_PIXELS } from "@t3tools/shared/avalonBillPhotoSize";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";

import { resolveAttachmentRelativePath } from "../../attachmentPaths.ts";
import {
  createDeterministicAttachmentId,
  AVALON_ATTACHMENT_ID_PREFIX,
  resolveAttachmentPath,
} from "../../attachmentStore.ts";
import { cutBillPage } from "./billCutter.ts";
import { BILL_MODEL_IMAGE_BYTES } from "./billCutterProtocol.ts";

const previews = Semaphore.makeUnsafe(1);
const MAX_JPEG_HEADER_SEGMENTS = 1024;

const isJpegStart = (bytes: Uint8Array) =>
  bytes.byteLength >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8;

// Returns 1..8 only when tag 0x0112 is explicitly present, so an APP1 without it keeps scanning.
const exifOrientationFromApp1 = (segment: Uint8Array): number | undefined => {
  if (
    segment.byteLength < 18 ||
    segment[4] !== 0x45 ||
    segment[5] !== 0x78 ||
    segment[6] !== 0x69 ||
    segment[7] !== 0x66
  )
    return undefined;
  const tiff = 10;
  const end = segment.byteLength;
  if (end - tiff < 8) return undefined;
  const littleEndian = segment[tiff] === 0x49 && segment[tiff + 1] === 0x49;
  if (!littleEndian && !(segment[tiff] === 0x4d && segment[tiff + 1] === 0x4d)) return undefined;
  const view = new DataView(segment.buffer, segment.byteOffset, segment.byteLength);
  const ifd = tiff + view.getUint32(tiff + 4, littleEndian);
  if (ifd + 2 > end) return undefined;
  const entries = view.getUint16(ifd, littleEndian);
  for (let i = 0; i < entries; i += 1) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > end) return undefined;
    if (view.getUint16(entry, littleEndian) === 0x0112) {
      const value = view.getUint16(entry + 8, littleEndian);
      return value >= 1 && value <= 8 ? value : undefined;
    }
  }
  return undefined;
};

// Walk JPEG markers past 256 KiB of EXIF/XMP/ICC segments without loading the whole file.
const readJpegHeaderFromFile = Effect.fnUntraced(function* (file: FileSystem.File) {
  let position = 2;
  let frame: ImageDimensions | null = null;
  let orientation: number | undefined;
  for (let segments = 0; segments < MAX_JPEG_HEADER_SEGMENTS; segments += 1) {
    const chunk = yield* file.readAlloc(16, { position: BigInt(position) });
    if (Option.isNone(chunk) || chunk.value.byteLength < 2) break;
    const buf = chunk.value;
    if (buf[0] !== 0xff) break;
    let i = 1;
    while (i < buf.byteLength && buf[i] === 0xff) i += 1;
    if (i >= buf.byteLength) {
      position += i - 1;
      continue;
    }
    const marker = buf[i]!;
    const markerStart = position + i - 1;
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      position = markerStart + 2;
      continue;
    }
    const head =
      i + 9 <= buf.byteLength
        ? buf.subarray(i - 1)
        : Option.getOrUndefined(yield* file.readAlloc(10, { position: BigInt(markerStart) }));
    if (head === undefined || head.byteLength < 4) break;
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const length = view.getUint16(2);
    if (length < 2) break;
    if (
      frame === null &&
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc
    ) {
      if (head.byteLength < 9) break;
      const height = view.getUint16(5);
      const width = view.getUint16(7);
      frame = { width, height };
    } else if (
      marker === 0xe1 &&
      orientation === undefined &&
      length >= 16 &&
      head.byteLength >= 8 &&
      head[4] === 0x45 &&
      head[5] === 0x78 &&
      head[6] === 0x69 &&
      head[7] === 0x66
    ) {
      const app1 = yield* file.readAlloc(2 + length, { position: BigInt(markerStart) });
      if (Option.isSome(app1) && app1.value.byteLength >= 2 + length) {
        orientation = exifOrientationFromApp1(app1.value);
      }
    }
    if (frame !== null && orientation !== undefined) break;
    position = markerStart + 2 + length;
  }
  if (frame === null || frame.width <= 0 || frame.height <= 0) return null;
  const resolved = orientation ?? 1;
  const size =
    resolved >= 5 && resolved <= 8 ? { width: frame.height, height: frame.width } : frame;
  return { size, isJpeg: true as const, orientation: resolved };
});

const readPhotoHeader = (fs: FileSystem.FileSystem, source: string, needOrientation: boolean) =>
  fs.open(source, { flag: "r" }).pipe(
    Effect.flatMap(
      Effect.fnUntraced(function* (file: FileSystem.File) {
        const header = yield* file.readAlloc(IMAGE_DIMENSIONS_HEADER_BYTES);
        if (Option.isNone(header)) return null;
        const bytes = header.value;
        const isJpeg = isJpegStart(bytes);
        const size = readImageDimensions(bytes);
        const orientation = isJpeg ? readJpegOrientation(bytes) : 1;
        if (
          isJpeg &&
          bytes.byteLength === IMAGE_DIMENSIONS_HEADER_BYTES &&
          (size === null || (needOrientation && orientation === 1))
        ) {
          return (
            (yield* readJpegHeaderFromFile(file)) ??
            (size === null ? null : { size, isJpeg: true as const, orientation })
          );
        }
        return size === null ? null : { size, isJpeg, orientation };
      }),
    ),
    Effect.scoped,
  );

export const billPhotoPreviewId = (sourceId: string, kind: "bill" | "chat" = "bill") => {
  const id = createDeterministicAttachmentId(
    AVALON_ATTACHMENT_ID_PREFIX.slice(0, -1),
    `${sourceId}#${kind}-preview-v1`,
  );
  return id === null ? null : `${id}-jpg`;
};

export const billPhotoPreviewPath = (
  attachmentsDir: string,
  sourceId: string,
  kind: "bill" | "chat" = "bill",
) => {
  const id = billPhotoPreviewId(sourceId, kind);
  return id === null
    ? null
    : resolveAttachmentRelativePath({ attachmentsDir, relativePath: `${id}.jpg` });
};

export const billPhotoForModel = Effect.fn("AvalonBills.photoForModel")(
  function* (
    attachmentsDir: string,
    attachment: ChatAttachment,
    {
      cachedOnly = false,
      kind = "bill",
    }: {
      readonly cachedOnly?: boolean;
      readonly kind?: "bill" | "chat";
    } = {},
  ) {
    const fs = yield* FileSystem.FileSystem;
    const source = resolveAttachmentPath({ attachmentsDir, attachment });
    const id = billPhotoPreviewId(attachment.id, kind);
    if (source === null || id === null) return undefined;
    const image: ChatImageAttachment = {
      type: "image",
      id,
      name: attachment.name,
      mimeType: "image/jpeg",
      sizeBytes: attachment.sizeBytes,
    };
    const path = resolveAttachmentRelativePath({ attachmentsDir, relativePath: `${id}.jpg` });
    if (path === null) return undefined;
    const readCached = fs.stat(path).pipe(
      Effect.map((info) =>
        info.type === "File" ? { ...image, sizeBytes: Number(info.size) } : undefined,
      ),
      Effect.orElseSucceed(() => undefined),
    );
    if (cachedOnly || kind === "chat") {
      const cached = yield* readCached;
      if (cached !== undefined) return (yield* fs.exists(source)) ? cached : undefined;
      if (cachedOnly && attachment.sizeBytes > BILL_MODEL_IMAGE_BYTES) return undefined;
    }
    const header = yield* readPhotoHeader(fs, source, kind === "bill");
    if (header === null || header.size.width * header.size.height > BILL_PHOTO_MAX_PIXELS)
      return undefined;
    // Only the bill reader may reuse a small unrotated JPEG. Chat always validates by decoding.
    if (
      kind === "bill" &&
      Math.max(header.size.width, header.size.height) <= IMAGE_ATTACHMENT_MAX_EDGE &&
      attachment.sizeBytes <= BILL_MODEL_IMAGE_BYTES &&
      header.isJpeg &&
      header.orientation === 1
    )
      return attachment;

    if (cachedOnly) return undefined;

    return yield* previews.withPermit(
      Effect.gen(function* () {
        if (!(yield* fs.exists(source))) return undefined;
        const cached = yield* readCached;
        if (cached !== undefined) return cached;
        const bytes = yield* fs.readFile(source);
        const { outcome } = yield* cutBillPage({
          kind: "photo",
          bytes,
          boxes: [],
          ...(kind === "chat" ? { preview: "chat" } : {}),
        });
        if (outcome._tag !== "cut" || outcome.preview === undefined) return undefined;
        const jpeg = outcome.preview;
        const partial = `${path}.part`;
        yield* fs.writeFile(partial, jpeg).pipe(
          Effect.andThen(
            Effect.uninterruptible(
              Effect.gen(function* () {
                yield* fs.rename(partial, path);
                // A chat clear may delete the original while its preview is being drawn.
                if (!(yield* fs.exists(source))) yield* fs.remove(path, { force: true });
              }),
            ),
          ),
          Effect.ensuring(fs.remove(partial, { force: true }).pipe(Effect.ignore)),
        );
        if (!(yield* fs.exists(path))) return undefined;
        return { ...image, sizeBytes: jpeg.byteLength };
      }),
    );
  },
  Effect.orElseSucceed(() => undefined),
);
