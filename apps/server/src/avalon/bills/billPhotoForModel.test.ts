import * as NodeBuffer from "node:buffer";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import {
  IMAGE_DIMENSIONS_HEADER_BYTES,
  readImageDimensions,
  readJpegOrientation,
} from "@t3tools/shared/imageDimensions";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import { resolveAttachmentPath } from "../../attachmentStore.ts";
import * as ServerConfig from "../../config.ts";
import { withJpegOrientation } from "../../../scripts/avalon-bill-cutter-benchmark.ts";
import { BILL_MODEL_IMAGE_BYTES, CHAT_MODEL_IMAGE_BYTES } from "./billCutterProtocol.ts";
import { billPhotoForModel } from "./billPhotoForModel.ts";

const app2PaddingSegments = (minBytes: number) => {
  const segments: Array<NodeBuffer.Buffer> = [];
  let total = 0;
  while (total < minBytes) {
    const payloadLength = 60_000;
    const segment = NodeBuffer.Buffer.alloc(4 + payloadLength);
    segment[0] = 0xff;
    segment[1] = 0xe2;
    segment.writeUInt16BE(payloadLength + 2, 2);
    segment.write("ICC_PROFILE\0", 4, "ascii");
    segments.push(segment);
    total += segment.byteLength;
  }
  return NodeBuffer.Buffer.concat(segments);
};

const insertAfterSoi = (jpeg: Uint8Array, extra: Uint8Array) =>
  NodeBuffer.Buffer.concat([
    NodeBuffer.Buffer.from(jpeg.subarray(0, 2)),
    NodeBuffer.Buffer.from(extra),
    NodeBuffer.Buffer.from(jpeg.subarray(2)),
  ]);

const makeTwoToneJpeg = async (width: number, height: number) => {
  const sheet = createCanvas(width, height);
  const context = sheet.getContext("2d");
  context.fillStyle = "#dd2317";
  context.fillRect(0, 0, Math.floor(width / 2), height);
  context.fillStyle = "#165bdc";
  context.fillRect(Math.floor(width / 2), 0, width - Math.floor(width / 2), height);
  return await sheet.encode("jpeg", 90);
};

const testLayer = (prefix: string) =>
  ServerConfig.layerTest(process.cwd(), { prefix }).pipe(Layer.provideMerge(NodeServices.layer));

describe("billPhotoForModel", () => {
  it.effect(
    "preserves orientation and produces model previews for >256 KiB EXIF/APP JPEGs in bill and chat modes",
    () =>
      Effect.gen(function* () {
        const base = yield* Effect.promise(() => makeTwoToneJpeg(2400, 1200));
        // Put >256 KiB of APP2 segments after EXIF so SOF sits past IMAGE_DIMENSIONS_HEADER_BYTES.
        const rotated = withJpegOrientation(base, 6);
        const exifLength = NodeBuffer.Buffer.from(rotated).readUInt16BE(4);
        const exifEnd = 2 + 2 + exifLength;
        const padding = app2PaddingSegments(IMAGE_DIMENSIONS_HEADER_BYTES + 32 * 1024);
        const oversizedMeta = NodeBuffer.Buffer.concat([
          NodeBuffer.Buffer.from(rotated.subarray(0, exifEnd)),
          padding,
          NodeBuffer.Buffer.from(rotated.subarray(exifEnd)),
        ]);
        // Confirm the first 256 KiB window alone cannot see SOF.
        assert.isNull(
          readImageDimensions(oversizedMeta.subarray(0, IMAGE_DIMENSIONS_HEADER_BYTES)),
        );
        assert.deepStrictEqual(readImageDimensions(oversizedMeta), { width: 1200, height: 2400 });
        assert.strictEqual(readJpegOrientation(oversizedMeta), 6);

        const { attachmentsDir } = yield* ServerConfig.ServerConfig;
        const fs = yield* FileSystem.FileSystem;
        yield* fs.makeDirectory(attachmentsDir, { recursive: true });
        const attachment: ChatAttachment = {
          type: "image",
          id: `${STORED_ID.attachmentDash}exif-large-jpg`,
          name: "receipt.jpg",
          mimeType: "image/jpeg",
          sizeBytes: oversizedMeta.byteLength,
        };
        const sourcePath = resolveAttachmentPath({ attachmentsDir, attachment })!;
        yield* fs.writeFile(sourcePath, oversizedMeta);

        const billPreview = yield* billPhotoForModel(attachmentsDir, attachment, { kind: "bill" });
        assert.isDefined(billPreview);
        assert.notStrictEqual(billPreview!.id, attachment.id);
        assert.isAtMost(billPreview!.sizeBytes, BILL_MODEL_IMAGE_BYTES);
        const billBytes = yield* fs.readFile(
          resolveAttachmentPath({ attachmentsDir, attachment: billPreview! })!,
        );
        assert.deepStrictEqual(readImageDimensions(billBytes), { width: 1000, height: 2000 });
        assert.strictEqual(readJpegOrientation(billBytes), 1);
        // Verify red half rotated to the top under EXIF orientation 6.
        const decoded = yield* Effect.promise(() => loadImage(NodeBuffer.Buffer.from(billBytes)));
        const check = createCanvas(decoded.width, decoded.height).getContext("2d");
        check.drawImage(decoded, 0, 0);
        const [red, , blue] = check.getImageData(decoded.width / 2, decoded.height / 4, 1, 1).data;
        assert.isAbove(red!, 180);
        assert.isBelow(blue!, 70);

        const chatPreview = yield* billPhotoForModel(attachmentsDir, attachment, { kind: "chat" });
        assert.isDefined(chatPreview);
        assert.notStrictEqual(chatPreview!.id, attachment.id);
        assert.isAtMost(chatPreview!.sizeBytes, CHAT_MODEL_IMAGE_BYTES);
        const chatBytes = yield* fs.readFile(
          resolveAttachmentPath({ attachmentsDir, attachment: chatPreview! })!,
        );
        assert.deepStrictEqual(readImageDimensions(chatBytes), { width: 784, height: 1568 });
        assert.strictEqual(readJpegOrientation(chatBytes), 1);
      }).pipe(Effect.provide(testLayer("avalon-bill-photo-exif-"))),
  );

  it.effect(
    "detects EXIF orientation placed after >256 KiB of APP segments and handles small upright JPEGs",
    () =>
      Effect.gen(function* () {
        const base = yield* Effect.promise(() => makeTwoToneJpeg(200, 100));
        const padding = app2PaddingSegments(IMAGE_DIMENSIONS_HEADER_BYTES + 16 * 1024);
        // Put APP2 padding BEFORE EXIF orientation 6 so both EXIF and SOF sit past 256 KiB.
        const rotatedAfterPadding = insertAfterSoi(withJpegOrientation(base, 6), padding);
        const uprightAfterPadding = insertAfterSoi(base, padding);
        assert.isNull(
          readImageDimensions(rotatedAfterPadding.subarray(0, IMAGE_DIMENSIONS_HEADER_BYTES)),
        );
        assert.isNull(
          readImageDimensions(uprightAfterPadding.subarray(0, IMAGE_DIMENSIONS_HEADER_BYTES)),
        );

        const { attachmentsDir } = yield* ServerConfig.ServerConfig;
        const fs = yield* FileSystem.FileSystem;
        yield* fs.makeDirectory(attachmentsDir, { recursive: true });

        const rotatedAttachment: ChatAttachment = {
          type: "image",
          id: `${STORED_ID.attachmentDash}exif-late-rot-jpg`,
          name: "late-rot.jpg",
          mimeType: "image/jpeg",
          sizeBytes: rotatedAfterPadding.byteLength,
        };
        const uprightAttachment: ChatAttachment = {
          type: "image",
          id: `${STORED_ID.attachmentDash}exif-late-up-jpg`,
          name: "late-up.jpg",
          mimeType: "image/jpeg",
          sizeBytes: uprightAfterPadding.byteLength,
        };
        yield* fs.writeFile(
          resolveAttachmentPath({ attachmentsDir, attachment: rotatedAttachment })!,
          rotatedAfterPadding,
        );
        yield* fs.writeFile(
          resolveAttachmentPath({ attachmentsDir, attachment: uprightAttachment })!,
          uprightAfterPadding,
        );

        const rotatedBill = yield* billPhotoForModel(attachmentsDir, rotatedAttachment, {
          kind: "bill",
        });
        assert.isDefined(rotatedBill);
        // Must re-encode to apply orientation 6 rather than reusing the raw rotated file.
        assert.notStrictEqual(rotatedBill!.id, rotatedAttachment.id);
        const rotatedBytes = yield* fs.readFile(
          resolveAttachmentPath({ attachmentsDir, attachment: rotatedBill! })!,
        );
        assert.deepStrictEqual(readImageDimensions(rotatedBytes), { width: 100, height: 200 });
        assert.strictEqual(readJpegOrientation(rotatedBytes), 1);

        const uprightBill = yield* billPhotoForModel(attachmentsDir, uprightAttachment, {
          kind: "bill",
        });
        assert.deepStrictEqual(uprightBill, uprightAttachment);

        const uprightChat = yield* billPhotoForModel(attachmentsDir, uprightAttachment, {
          kind: "chat",
        });
        assert.isDefined(uprightChat);
        assert.notStrictEqual(uprightChat!.id, uprightAttachment.id);
        const chatBytes = yield* fs.readFile(
          resolveAttachmentPath({ attachmentsDir, attachment: uprightChat! })!,
        );
        assert.deepStrictEqual(readImageDimensions(chatBytes), { width: 200, height: 100 });
      }).pipe(Effect.provide(testLayer("avalon-bill-photo-late-exif-"))),
  );

  it.effect("still rejects a >50 MP JPEG even when SOF sits past 256 KiB of APP segments", () =>
    Effect.gen(function* () {
      const padding = app2PaddingSegments(IMAGE_DIMENSIONS_HEADER_BYTES + 16 * 1024);
      // 10000 x 5100 = 51 MP SOF0 header after >256 KiB padding.
      const sof0 = NodeBuffer.Buffer.from([
        0xff, 0xc0, 0x00, 0x0b, 0x08, 0x13, 0xec, 0x27, 0x10, 0x01, 0x01, 0x11, 0x00, 0xff, 0xd9,
      ]);
      const huge = NodeBuffer.Buffer.concat([NodeBuffer.Buffer.from([0xff, 0xd8]), padding, sof0]);
      const { attachmentsDir } = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      yield* fs.makeDirectory(attachmentsDir, { recursive: true });
      const attachment: ChatAttachment = {
        type: "image",
        id: `${STORED_ID.attachmentDash}exif-huge-mp-jpg`,
        name: "huge.jpg",
        mimeType: "image/jpeg",
        sizeBytes: huge.byteLength,
      };
      yield* fs.writeFile(resolveAttachmentPath({ attachmentsDir, attachment })!, huge);
      assert.isUndefined(yield* billPhotoForModel(attachmentsDir, attachment, { kind: "bill" }));
    }).pipe(Effect.provide(testLayer("avalon-bill-photo-huge-mp-"))),
  );

  it.effect(
    "keeps scanning past an Exif APP1 segment without an orientation tag to find orientation 6 past 256 KiB",
    () =>
      Effect.gen(function* () {
        const base = yield* Effect.promise(() => makeTwoToneJpeg(200, 100));
        // Valid Exif APP1 header with 0 IFD entries (no 0x0112 orientation tag).
        const emptyExifApp1 = NodeBuffer.Buffer.from([
          0xff, 0xe1, 0x00, 0x16, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x49, 0x49, 0x2a, 0x00, 0x08,
          0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        ]);
        const padding = app2PaddingSegments(IMAGE_DIMENSIONS_HEADER_BYTES + 16 * 1024);
        const rotated = withJpegOrientation(base, 6);
        const combined = NodeBuffer.Buffer.concat([
          NodeBuffer.Buffer.from(rotated.subarray(0, 2)),
          emptyExifApp1,
          padding,
          NodeBuffer.Buffer.from(rotated.subarray(2)),
        ]);
        assert.isNull(readImageDimensions(combined.subarray(0, IMAGE_DIMENSIONS_HEADER_BYTES)));
        assert.strictEqual(readJpegOrientation(combined), 6);

        const { attachmentsDir } = yield* ServerConfig.ServerConfig;
        const fs = yield* FileSystem.FileSystem;
        yield* fs.makeDirectory(attachmentsDir, { recursive: true });
        const attachment: ChatAttachment = {
          type: "image",
          id: `${STORED_ID.attachmentDash}exif-empty-then-rot-jpg`,
          name: "empty-then-rot.jpg",
          mimeType: "image/jpeg",
          sizeBytes: combined.byteLength,
        };
        yield* fs.writeFile(resolveAttachmentPath({ attachmentsDir, attachment })!, combined);

        const preview = yield* billPhotoForModel(attachmentsDir, attachment, { kind: "bill" });
        assert.isDefined(preview);
        assert.notStrictEqual(preview!.id, attachment.id);
        const bytes = yield* fs.readFile(
          resolveAttachmentPath({ attachmentsDir, attachment: preview! })!,
        );
        assert.deepStrictEqual(readImageDimensions(bytes), { width: 100, height: 200 });
        assert.strictEqual(readJpegOrientation(bytes), 1);
      }).pipe(Effect.provide(testLayer("avalon-bill-photo-empty-exif-"))),
  );
});
