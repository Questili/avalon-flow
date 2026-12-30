// Loaded first: the chat and trigger modules import each other.
import "../chat/AvalonChatService.ts";
// oxlint-disable effecttsgo/node-builtin-import -- uploads are bytes laid in the test's attachments directory.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { AvalonBillsListResult } from "@t3tools/contracts/avalonBills";
import { readImageDimensions, readJpegOrientation } from "@t3tools/shared/imageDimensions";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Stream from "effect/Stream";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Tracer from "effect/Tracer";

import { TEST_UPLOAD_OWNER } from "../../assets/AttachmentUpload.testkit.ts";
import { resolveAttachmentPathById } from "../../attachmentStore.ts";
import { billPhoto, scannedBillPdf } from "../../../scripts/avalon-bill-cutter-benchmark.ts";
import * as ServerConfig from "../../config.ts";
import * as AttachmentStore from "../chat/AvalonAttachmentStore.ts";
import * as AvalonChatHub from "../chat/AvalonChatHub.ts";
import * as AvalonChatRepository from "../chat/AvalonChatRepository.ts";
import * as AvalonRefreshHub from "../chat/AvalonRefreshHub.ts";
import { billPhotoMode, AvalonTurnContent } from "../lead/turn/content.ts";
import * as Bills from "./bills.ts";
import type { BillBox } from "./billCutterProtocol.ts";
import { cutBillPage } from "./billCutter.ts";
import { billTurn } from "./billTurn.ts";
import { billPhotoPreviewId, billPhotoPreviewPath } from "./billPhotoForModel.ts";
import { outsideIn } from "../spaceEngine/build/outside.ts";
import * as SpaceRecords from "../spaceEngine/service/SpaceRecords.ts";
import type { Who } from "../spaceEngine/types.ts";
import {
  canVoidBillRecord,
  createBillRecord,
  requireBillTarget,
  voidBillRecord,
} from "./spaceTarget.ts";
import {
  orgId,
  rhea,
  meera,
  zoya,
  finance,
  NOW,
  as,
  services,
  layer,
  upload,
  seed,
  ownerWho,
  spaceExpenses,
  spaceFigure,
  seedBaseOnly,
  card,
  claimTurn,
  endTurn,
  billRows,
  read,
  threeBoxes,
  stripes,
  addPage,
  photoPage,
  firstCut,
} from "./bills.testkit.ts";

const nineBoxes = [15, 348, 681].flatMap((y) =>
  [15, 348, 681].map((x) => [x, y, 304, 304] as const),
);
const padded = ([x, y, w, h]: BillBox) => {
  const left = Math.max(0, x - 20);
  const top = Math.max(0, y - 20);
  return [left, top, Math.min(1000, x + w + 20) - left, Math.min(1000, y + h + 20) - top] as const;
};
const signature = (image: Awaited<ReturnType<typeof loadImage>>, box: BillBox) => {
  const [x, y, w, h] = box;
  const side = 384;
  const ctx = createCanvas(side, side).getContext("2d");
  ctx.drawImage(
    image,
    (x * image.width) / 1000,
    (y * image.height) / 1000,
    (w * image.width) / 1000,
    (h * image.height) / 1000,
    0,
    0,
    side,
    side,
  );
  return ctx.getImageData(0, 0, side, side).data;
};
const distance = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
  let sum = 0;
  for (let i = 0; i < a.length; i += 4)
    sum += Math.abs(Math.min(175, a[i]!) - Math.min(175, b[i]!));
  return sum;
};

describe("bill_cut", () => {
  it.effect.each([false, true])(
    "cuts all nine original slips using boxes on the capped upright model image (EXIF: %s)",
    (rotated) =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const { attachmentsDir } = yield* ServerConfig.ServerConfig;
        const stored = (id: string) =>
          NodeFS.readFileSync(resolveAttachmentPathById({ attachmentsDir, attachmentId: id })!);
        const bytes = yield* Effect.promise(() => billPhoto(4032, 3024, rotated));
        assert.strictEqual(readJpegOrientation(bytes), rotated ? 6 : 1);
        yield* addPage(yield* upload("page.jpg", bytes, "image/jpeg"));
        const { wakeupId, events } = yield* claimTurn(1);
        const event = events.find((one) => one._tag === "bills.read")!;
        const turn = (yield* billTurn(orgId, event))!;
        const original = stored(turn.attachments[0]!.id);
        assert.deepStrictEqual(
          readImageDimensions(original),
          rotated ? { width: 3024, height: 4032 } : { width: 4032, height: 3024 },
        );
        assert.isTrue(original.equals(Buffer.from(bytes)));

        const prepare = (yield* AvalonTurnContent).prepare;
        const model = yield* prepare({ ...turn, billPhotos: true });
        const [attachment] = model.attachments;
        assert.isDefined(attachment);
        const jpeg = stored(attachment!.id);
        const upright = rotated ? { width: 1500, height: 2000 } : { width: 2000, height: 1500 };
        assert.deepStrictEqual(readImageDimensions(jpeg), upright);
        assert.strictEqual(readJpegOrientation(jpeg), 1);
        const previewPath = resolveAttachmentPathById({
          attachmentsDir,
          attachmentId: attachment!.id,
        })!;
        NodeFS.utimesSync(previewPath, 10_000, 10_000);
        assert.deepStrictEqual(
          (yield* prepare({ ...turn, billPhotos: true })).attachments,
          model.attachments,
        );
        assert.strictEqual(NodeFS.statSync(previewPath).mtimeMs, 10_000_000);
        const ordinary = yield* prepare(turn);
        assert.notStrictEqual(ordinary.attachments[0]?.id, turn.attachments[0]?.id);
        const chatJpeg = stored(ordinary.attachments[0]!.id);
        assert.deepStrictEqual(
          readImageDimensions(chatJpeg),
          rotated ? { width: 1176, height: 1568 } : { width: 1568, height: 1176 },
        );
        assert.strictEqual(readJpegOrientation(chatJpeg), 1);
        assert.isTrue(stored(turn.attachments[0]!.id).equals(original));

        const modelImage = yield* Effect.promise(() => loadImage(jpeg));
        const uprightOriginal = yield* Effect.promise(async () =>
          loadImage(Buffer.from(rotated ? await billPhoto(3024, 4032) : original)),
        );
        const modelSlips = nineBoxes.map((box) => signature(modelImage, padded(box)));
        const truth = nineBoxes.map((box) => signature(uprightOriginal, padded(box)));
        const nearest = (actual: Uint8ClampedArray) =>
          truth
            .map((ref, index) => ({ index, error: distance(ref, actual) }))
            .sort((a, b) => a.error - b.error)[0]!.index;
        assert.deepStrictEqual(
          modelSlips.map(nearest),
          nineBoxes.map((_, i) => i),
        );

        yield* Bills.cut({ orgId, agentId: finance, wakeupId }, { bill: "B1", boxes: nineBoxes });
        const pieces = yield* sql<{ id: string }>`SELECT attachment_id AS id FROM avalon_bill_reads
        WHERE org_id = ${orgId} AND parent_sha256 IS NOT NULL ORDER BY position`;
        assert.lengthOf(pieces, 9);
        const crops = yield* Effect.forEach(pieces, ({ id }) =>
          Effect.promise(async () => {
            const full = stored(id);
            const crop = await loadImage(full);
            assert.isAbove(Math.max(crop.width, crop.height), 1200);
            assert.strictEqual(crop.width > crop.height, !rotated);
            assert.strictEqual(readJpegOrientation(full), 1);
            return signature(crop, [0, 0, 1000, 1000]);
          }),
        );
        assert.deepStrictEqual(crops.map(nearest), modelSlips.map(nearest));
        assert.isTrue(stored(turn.attachments[0]!.id).equals(original));
      }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses an original over 50 MP before queuing it", () =>
    Effect.gen(function* () {
      yield* seed;
      const header = Buffer.from("89504e470d0a1a0a0000000d4948445200002710000013ec", "hex");
      const input = yield* upload("too-many-pixels.png", header);
      const result = yield* addPage(input);
      assert.deepStrictEqual(result.added, []);
      assert.deepStrictEqual(result.refused, [
        {
          attachmentId: input.id,
          name: input.name,
          reason: "This photo is too large to cut: take it under 50 megapixels.",
        },
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("answers a twenty-photo add before calling the cutter", () =>
    Effect.gen(function* () {
      yield* seed;
      const photo = yield* Effect.promise(() => billPhoto(3200, 2400));
      const attachments = yield* Effect.forEach(
        Array.from({ length: 20 }, (_, n) => n),
        (n) => upload(`bill-${n}.jpg`, Buffer.concat([photo, Buffer.from([n])]), "image/jpeg"),
      );
      let cuts = 0;
      const tracer = Tracer.make({
        span: (options) => {
          if (options.name === "AvalonBills.cutBillPage") cuts++;
          return new Tracer.NativeSpan(options);
        },
      });
      const added = yield* Bills.add(
        as(rhea),
        { orgId, attachments, clientRequestId: "twenty-photos" },
        TEST_UPLOAD_OWNER,
      ).pipe(Effect.withTracer(tracer));
      assert.lengthOf(added.added, 20);
      assert.strictEqual(cuts, 0);
      yield* (yield* Bills.AvalonBillPreviews).drain;
      const hub = yield* AvalonRefreshHub.AvalonRefreshHub;
      const revisions = Option.getOrThrow(yield* Stream.runHead(hub.changes(orgId)));
      // One refresh for the whole batch: one a copy would reload Money's screens once a photo.
      assert.strictEqual(revisions.moneyStatements, 1);
      const { bills } = yield* Bills.list(as(rhea), { orgId, batchId: added.batchId });
      assert.lengthOf(
        bills.filter(({ preview }) => preview !== undefined),
        20,
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("reads an original when the preview worker was interrupted by a restart", () =>
    Effect.gen(function* () {
      yield* seed;
      const fs = yield* FileSystem.FileSystem;
      const entered = yield* Deferred.make<void>();
      const blockedPreviewWorker = Bills.previewLayer.pipe(
        Layer.provide(
          Layer.succeed(FileSystem.FileSystem, {
            ...fs,
            open: () => Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never)),
          }),
        ),
      );
      const photo = yield* Effect.promise(() => billPhoto(2400, 1800));
      const attachment = yield* upload("before-restart.jpg", photo, "image/jpeg");
      const added = yield* Effect.gen(function* () {
        const result = yield* addPage(attachment, "preview-restart");
        yield* Deferred.await(entered);
        return result;
      }).pipe(Effect.provide(blockedPreviewWorker));

      const list = Bills.list(as(rhea), { orgId, batchId: added.batchId });
      const [before] = (yield* list).bills;
      assert.isUndefined(before!.preview);
      const { attachmentsDir } = yield* ServerConfig.ServerConfig;
      const source = resolveAttachmentPathById({
        attachmentsDir,
        attachmentId: before!.file.attachmentId,
      })!;
      assert.deepStrictEqual(Buffer.from(yield* fs.readFile(source)), Buffer.from(photo));

      const { wakeupId, events } = yield* claimTurn(1, finance, { preparePhotos: false });
      assert.strictEqual(billPhotoMode(events), "legacy");
      const event = events.find((one) => one._tag === "bills.read")!;
      const ready = (yield* Bills.prepareClaimedPhotos(event, wakeupId))!;
      const turn = (yield* billTurn(orgId, ready))!;
      const content = yield* (yield* AvalonTurnContent).prepare({
        ...turn,
        billPhotos: billPhotoMode([ready]),
      });
      assert.deepStrictEqual(turn.ids, ["B1"]);
      assert.deepStrictEqual(
        content.attachments.map(({ id }) => id),
        [billPhotoPreviewId(before!.file.attachmentId)],
      );
      yield* read({
        bill: "B1",
        vendor: "Inkspot Cloud",
        amount: "42",
        currency: "INR",
        date: "2026-11-19",
      });
      yield* endTurn(wakeupId);
      const [after] = (yield* list).bills;
      assert.strictEqual(after!.state, "read");
      assert.deepStrictEqual(after!.file, before!.file);
      assert.strictEqual(after!.preview?.attachmentId, content.attachments[0]?.id);
    }).pipe(Effect.provide(services)),
  );

  it.effect("twelve large phone originals are read in one turn when their shown copies fit", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const jpeg = yield* Effect.promise(() => createCanvas(400, 300).encode("jpeg", 90));
      // A phone's original: a readable JPEG of about 6 MiB, each one different bytes.
      const files = yield* Effect.forEach(
        Array.from({ length: 12 }, (_, i) => i + 1),
        (n) =>
          upload(
            `IMG_000${n}.jpg`,
            Buffer.concat([jpeg, Buffer.alloc(6 * 1024 * 1024, n)]),
            "image/jpeg",
          ),
      );
      yield* Bills.add(
        as(rhea),
        { orgId, attachments: files, clientRequestId: "twelve-copies" },
        TEST_UPLOAD_OWNER,
      );
      const queued = yield* sql<{
        bills: number;
      }>`SELECT json_array_length(json, '$.bills') AS bills
        FROM avalon_events WHERE org_id = ${orgId} AND tag = 'bills.read' ORDER BY event_id`;
      assert.deepStrictEqual(queued, [{ bills: 12 }]);
      const { events } = yield* claimTurn(1);
      const turn = (yield* billTurn(
        orgId,
        events.find((one) => one._tag === "bills.read")!,
      ))!;
      const model = yield* (yield* AvalonTurnContent).prepare({ ...turn, billPhotos: true });
      assert.lengthOf(model.attachments, 12);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("splits an unprepared turn when the shown pictures cross the byte ceiling", () =>
    Effect.gen(function* () {
      yield* seed;
      const jpeg = yield* Effect.promise(() => createCanvas(400, 300).encode("jpeg", 90));
      const files = yield* Effect.forEach([1, 2, 3, 4, 5, 6, 7], (n) =>
        upload(
          `large-${n}.jpg`,
          Buffer.concat([jpeg, Buffer.alloc(3 * 1024 * 1024, n)]),
          "image/jpeg",
        ),
      );
      yield* Bills.add(
        as(rhea),
        { orgId, attachments: files, clientRequestId: "shown-bytes" },
        TEST_UPLOAD_OWNER,
      );
      const { events, wakeupId } = yield* claimTurn(1);
      const event = events.find((entry) => entry._tag === "bills.read")!;
      const turn = (yield* billTurn(orgId, event))!;
      const model = yield* (yield* AvalonTurnContent).prepare({ ...turn, billPhotos: true });
      assert.lengthOf(event.bills, 6);
      assert.lengthOf(model.attachments, 6);
      assert.isAtMost(
        model.attachments.reduce((sum, file) => sum + file.sizeBytes, 0),
        20 * 1024 * 1024,
      );
      yield* endTurn(wakeupId);
      const next = yield* claimTurn(2);
      assert.lengthOf(next.events.find((entry) => entry._tag === "bills.read")!.bills, 1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("isolates one damaged photo and reads the other four in order", () =>
    Effect.gen(function* () {
      yield* seed;
      const jpeg = yield* Effect.promise(() => createCanvas(400, 300).encode("jpeg", 90));
      const files = yield* Effect.forEach([1, 2, 3, 4, 5], (n) =>
        n === 3
          ? upload(
              "IMG_0003.png",
              Buffer.from("89504e470d0a1a0a0000000d49484452000001900000012c", "hex"),
            )
          : upload(
              `IMG_000${n}.jpg`,
              Buffer.concat([jpeg, Buffer.alloc(5 * 1024 * 1024, n)]),
              "image/jpeg",
            ),
      );
      const added = yield* Bills.add(
        as(rhea),
        { orgId, attachments: files, clientRequestId: "one-damaged" },
        TEST_UPLOAD_OWNER,
      );
      const { wakeupId, events } = yield* claimTurn(1);
      const turns = events.filter((one) => one._tag === "bills.read");
      assert.lengthOf(turns, 1);
      const turn = (yield* billTurn(orgId, turns[0]!))!;
      const model = yield* (yield* AvalonTurnContent).prepare({ ...turn, billPhotos: true });
      for (const [index] of model.attachments.entries())
        yield* read({
          bill: `B${index + 1}`,
          vendor: "Inkspot Cloud",
          amount: String(index + 1),
          currency: "INR",
          date: "2026-11-19",
        });
      yield* endTurn(wakeupId);

      const { bills } = yield* Bills.list(as(rhea), { orgId, batchId: added.batchId });
      assert.deepStrictEqual(
        bills.map(({ state, problem, read }) => [state, problem, read.amount]),
        [
          ["read", undefined, "1"],
          ["read", undefined, "2"],
          ["unreadable", "Avalon Flow could not read this one", undefined],
          ["read", undefined, "3"],
          ["read", undefined, "4"],
        ],
      );
      assert.deepStrictEqual(turn.ids, ["B1", "B2", "B3", "B4"]);
      assert.deepStrictEqual(
        model.attachments.map(({ name }) => name),
        ["B1.jpg", "B2.jpg", "B3.jpg", "B4.jpg"],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("lists the existing photo preview or the small original, and never a PDF", () =>
    Effect.gen(function* () {
      yield* seed;
      const { attachmentsDir } = yield* ServerConfig.ServerConfig;
      const small = yield* Effect.promise(() => createCanvas(40, 30).encode("jpeg", 90));
      const wide = yield* Effect.promise(() => billPhoto(2400, 1800));
      const files = [
        yield* upload("wide.jpg", wide, "image/jpeg"),
        yield* upload("small.jpg", small, "image/jpeg"),
        yield* upload("bill.pdf", "%PDF fixture", "application/pdf"),
      ];
      const added = yield* Bills.add(
        as(rhea),
        { orgId, attachments: files, clientRequestId: "photo-previews" },
        TEST_UPLOAD_OWNER,
      );
      yield* (yield* Bills.AvalonBillPreviews).drain;
      const list = Bills.list(as(rhea), { orgId, batchId: added.batchId });
      const [photo, original, pdf] = (yield* list).bills;
      const id = billPhotoPreviewId(photo!.file.attachmentId)!;
      assert.deepStrictEqual(photo!.preview, {
        ...photo!.file,
        attachmentId: id,
        mimeType: "image/jpeg",
      });
      assert.deepStrictEqual(original!.preview, original!.file);
      assert.isUndefined(pdf!.preview);

      const path = NodePath.join(attachmentsDir, `${id}.jpg`);
      NodeFS.unlinkSync(path);
      assert.isUndefined((yield* list).bills[0]!.preview);
      assert.isFalse(NodeFS.existsSync(path));
      const { events } = yield* claimTurn(1, finance, { preparePhotos: false });
      const turn = (yield* billTurn(
        orgId,
        events.find((one) => one._tag === "bills.read")!,
      ))!;
      const prepare = (yield* AvalonTurnContent).prepare;
      assert.isEmpty((yield* prepare({ ...turn, billPhotos: true })).attachments);
      const legacy = yield* prepare({ ...turn, billPhotos: "legacy" });
      assert.strictEqual(legacy.attachments[0]?.id, id);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("never offers a copy bigger than the original it stands for", () =>
    Effect.gen(function* () {
      yield* seed;
      const { attachmentsDir } = yield* ServerConfig.ServerConfig;
      const blank = yield* Effect.promise(() => createCanvas(1600, 1200).encode("png"));
      const added = yield* Bills.add(
        as(rhea),
        {
          orgId,
          attachments: [yield* upload("blank.png", blank)],
          clientRequestId: "bigger-copy",
        },
        TEST_UPLOAD_OWNER,
      );
      yield* (yield* Bills.AvalonBillPreviews).drain;
      const [bill] = (yield* Bills.list(as(rhea), { orgId, batchId: added.batchId })).bills;
      const copy = NodePath.join(
        attachmentsDir,
        `${billPhotoPreviewId(bill!.file.attachmentId)}.jpg`,
      );
      assert.isAbove(NodeFS.statSync(copy).size, blank.byteLength);
      assert.isUndefined(bill!.preview);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a small WebP the cutter turns upright is shown to the model upright too", () =>
    Effect.gen(function* () {
      yield* seed;
      const { attachmentsDir } = yield* ServerConfig.ServerConfig;
      const webp = Buffer.from(yield* Effect.promise(() => stripes().encode("webp", 95)));
      // The encoder writes VP8X; set its EXIF flag and append an EXIF chunk saying orientation 6.
      const vp8x = Buffer.from(webp.subarray(12, 30));
      vp8x[8]! |= 0x08;
      const exif = Buffer.from("4d4d002a000000080001011200030000000100060000000000000000", "hex");
      const chunk = Buffer.concat([Buffer.from("EXIF"), Buffer.alloc(4), exif]);
      chunk.writeUInt32LE(exif.length, 4);
      const body = Buffer.concat([Buffer.from("WEBP"), vp8x, webp.subarray(30), chunk]);
      const riff = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), body]);
      riff.writeUInt32LE(body.length, 4);
      const { outcome } = yield* cutBillPage({ kind: "photo", bytes: riff, boxes: [] });
      assert.deepInclude(outcome, { frame: { width: 120, height: 300 } });
      yield* addPage(yield* upload("page.webp", riff, "image/webp"));
      const { events } = yield* claimTurn(1);
      const turn = (yield* billTurn(
        orgId,
        events.find((one) => one._tag === "bills.read")!,
      ))!;
      const model = yield* (yield* AvalonTurnContent).prepare({ ...turn, billPhotos: true });
      const shown = NodeFS.readFileSync(
        resolveAttachmentPathById({ attachmentsDir, attachmentId: model.attachments[0]!.id })!,
      );
      assert.deepStrictEqual(readImageDimensions(shown), { width: 120, height: 300 });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("stores a box over 2500 px full and caps it only in the next turn", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const { attachmentsDir } = yield* ServerConfig.ServerConfig;
      const stored = (id: string) =>
        NodeFS.readFileSync(resolveAttachmentPathById({ attachmentsDir, attachmentId: id })!);
      const bytes = yield* Effect.promise(() => createCanvas(3000, 1440).encode("jpeg", 90));
      const added = yield* addPage(yield* upload("wide.jpg", bytes, "image/jpeg"));
      const list = Bills.list(as(rhea), { orgId, batchId: added.batchId });
      const { wakeupId } = yield* claimTurn(1);
      yield* Bills.cut(
        { orgId, agentId: finance, wakeupId },
        { bill: "B1", boxes: [[0, 0, 1000, 900]] },
      );
      const [piece] = yield* sql<{ id: string }>`SELECT attachment_id AS id FROM avalon_bill_reads
        WHERE org_id = ${orgId} AND parent_sha256 IS NOT NULL`;
      const crop = stored(piece!.id);
      assert.deepStrictEqual(readImageDimensions(crop), { width: 3000, height: 1325 });
      assert.isUndefined((yield* list).bills[0]?.preview);
      yield* endTurn(wakeupId);
      const { events } = yield* claimTurn(2);
      const turn = (yield* billTurn(
        orgId,
        events.find((one) => one._tag === "bills.read")!,
      ))!;
      const model = yield* (yield* AvalonTurnContent).prepare({ ...turn, billPhotos: true });
      const [image] = model.attachments;
      assert.deepStrictEqual(readImageDimensions(stored(image!.id)), { width: 2000, height: 883 });
      assert.notStrictEqual(image!.id, piece!.id);
      assert.strictEqual((yield* list).bills[0]?.preview?.attachmentId, image!.id);
      assert.isTrue(stored(piece!.id).equals(crop));
      const store = yield* AttachmentStore.AvalonAttachmentStore;
      yield* store.remove([piece!.id]);
      assert.isNull(resolveAttachmentPathById({ attachmentsDir, attachmentId: image!.id }));
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "the photo is finished without an expense and stores three waiting JPEGs in box order",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const { attachmentsDir } = yield* ServerConfig.ServerConfig;
        const { added, cut } = yield* firstCut;
        assert.strictEqual(yield* Bills.sweep(), 0);
        assert.deepStrictEqual(cut, {
          bill: "B1",
          result: "Cut 3 pieces; each comes back as its own bill.",
        });
        const rows = yield* sql<{
          name: string;
          state: string;
          batchId: string;
          position: number;
          attachmentId: string;
          mimeType: string;
          parent: string | null;
          page: number | null;
          box: string | null;
        }>`SELECT name, state, batch_id AS "batchId", position, attachment_id AS "attachmentId",
          mime_type AS "mimeType", parent_sha256 AS parent, cut_page AS page, cut_box_json AS box
        FROM avalon_bill_reads WHERE org_id = ${orgId} ORDER BY position`;
        assert.deepStrictEqual(
          rows.map(({ name, state, batchId, position }) => [name, state, batchId, position]),
          [
            ["page.png", "read", added.batchId, 0],
            ...threeBoxes.map((_, i) => [
              `Photo 1 · bill ${i + 1} of 3`,
              "waiting",
              added.batchId,
              i + 1,
            ]),
          ],
        );
        for (const [i, row] of rows.slice(1).entries()) {
          assert.deepStrictEqual(
            [row.parent, row.page, row.box, row.mimeType],
            [added.added[0]!.sha256, 1, JSON.stringify(threeBoxes[i]), "image/jpeg"],
          );
          const file = resolveAttachmentPathById({
            attachmentsDir,
            attachmentId: row.attachmentId,
          })!;
          const bytes = NodeFS.readFileSync(file);
          assert.deepStrictEqual([...bytes.subarray(0, 2)], [255, 216]);
          const jpeg = yield* Effect.promise(() => loadImage(bytes));
          const sample = createCanvas(jpeg.width, jpeg.height).getContext("2d");
          sample.drawImage(jpeg, 0, 0);
          const pixel = sample.getImageData(jpeg.width >> 1, jpeg.height >> 1, 1, 1).data;
          assert.isAbove(pixel[i]!, 170);
          assert.isBelow(pixel[(i + 1) % 3]!, 40);
        }
        assert.deepStrictEqual(yield* spaceExpenses(), []);
        assert.include(yield* card(added.batchId), {
          total: 3,
          done: 0,
          text: "Reading 1 photo.",
        });
        assert.deepStrictEqual((yield* card(added.batchId)).counts, {
          read: 0,
          duplicate: 0,
          unreadable: 0,
          check: 0,
          already: 0,
        });
      }).pipe(Effect.provide(layer)),
  );

  it.effect("the next bills turn reads the three crops and a co-owner can keep just one", () =>
    Effect.gen(function* () {
      yield* seed;
      const { added, wakeupId } = yield* firstCut;
      yield* endTurn(wakeupId);
      const next = yield* claimTurn(2);
      const event = next.events[0];
      if (event?._tag !== "bills.read") return assert.fail("no crops turn");
      const turn = (yield* billTurn(orgId, event))!;
      assert.deepStrictEqual(turn.ids, ["B1", "B2", "B3"]);
      assert.deepStrictEqual(
        turn.attachments.map((file) => file.name),
        ["B1.jpg", "B2.jpg", "B3.jpg"],
      );
      for (const [i, bill] of turn.ids.entries())
        yield* read({
          bill,
          vendor: "Tidewater Freight",
          date: "2026-11-03",
          currency: "INR",
          amount: String(i + 1),
        });
      yield* endTurn(next.wakeupId);
      assert.deepStrictEqual(yield* spaceExpenses(), []);
      assert.deepStrictEqual(yield* spaceFigure("spending__to_pay"), {});
      const kept = yield* Bills.keepRead(as(meera), {
        orgId,
        batchId: added.batchId,
        clientRequestId: "keep-crops",
      });
      assert.lengthOf(kept.kept, 3);
      const saved = yield* spaceExpenses();
      const receipts = saved.map((row) => row.cells.receipt);
      assert.deepStrictEqual(
        receipts,
        turn.attachments.map((file) => file.id),
      );
      assert.strictEqual(new Set(receipts).size, 3);
      assert.deepStrictEqual(yield* spaceFigure("spending__spent"), { INR: 600 });
      assert.strictEqual((yield* card(added.batchId)).text, "3 kept.");
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "the unchanged client list schema sends crop names and counts but never the cut page",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const { added } = yield* firstCut;
        const encode = Schema.encodeEffect(AvalonBillsListResult);
        const mine = yield* encode(yield* Bills.list(as(meera), { orgId, batchId: added.batchId }));
        assert.deepStrictEqual(
          mine.bills.map((row) => [row.file.name, row.file.mimeType, row.state]),
          [
            ["Photo 1 · bill 1 of 3", "image/jpeg", "reading"],
            ["Photo 1 · bill 2 of 3", "image/jpeg", "reading"],
            ["Photo 1 · bill 3 of 3", "image/jpeg", "reading"],
          ],
        );
        const repo = yield* AvalonChatRepository.AvalonChatRepository;
        for (const row of mine.bills) {
          assert.deepStrictEqual(
            Option.getOrThrow(yield* repo.attachmentChat(row.file.attachmentId)),
            { orgId, chatId: row.file.chatId, messageId: row.file.messageId },
          );
        }
        const all = yield* encode(yield* Bills.list(as(rhea), { orgId }));
        assert.include(all.batches[0], { bills: 3 });
        assert.include(all.batches[0]!.states, { reading: 3, read: 0, unreadable: 0, check: 0 });
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a PDF can cut each page once and refuses an absent page without consuming a valid cut",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sheet = stripes();
        const jpeg = yield* Effect.promise(() => sheet.encode("jpeg", 90));
        const bytes = scannedBillPdf({
          jpeg,
          width: sheet.width,
          height: sheet.height,
          pageCount: 2,
          pageWidth: 120,
          pageHeight: 60,
        });
        const added = yield* addPage(yield* upload("pages.pdf", bytes, "application/pdf"));
        const { wakeupId } = yield* claimTurn(1);
        const cut = (page: number, box: BillBox) =>
          Bills.cut({ orgId, agentId: finance, wakeupId }, { bill: "B1", page, boxes: [box] });
        assert.include(yield* cut(1, threeBoxes[0]!), {
          result: "Cut 1 piece; it comes back as its own bill.",
        });
        assert.include(yield* cut(9, threeBoxes[1]!).pipe(Effect.flip), {
          message: "Avalon Flow couldn't cut this page. Nothing was cut.",
        });
        assert.include(yield* cut(2, threeBoxes[1]!), {
          result: "Cut 1 piece; it comes back as its own bill.",
        });
        assert.include(yield* cut(1, threeBoxes[2]!).pipe(Effect.flip), {
          message: "Page 1 was already cut. Nothing was cut.",
        });
        const sql = yield* SqlClient.SqlClient;
        assert.deepStrictEqual(
          yield* sql`SELECT name, cut_page AS page FROM avalon_bill_reads WHERE org_id = ${orgId}
            AND batch_id = ${added.batchId} AND parent_sha256 IS NOT NULL ORDER BY position`,
          [
            { name: "File 1 · page 1 · bill 1 of 1", page: 1 },
            { name: "File 1 · page 2 · bill 1 of 1", page: 2 },
          ],
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "only this turn's unanswered files can be cut and malformed cuts leave the file open",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* Bills.add(
          as(rhea),
          {
            orgId,
            clientRequestId: "add",
            attachments: [yield* photoPage, yield* upload("single.png", "ordinary bill")],
          },
          TEST_UPLOAD_OWNER,
        );
        const { wakeupId } = yield* claimTurn(1);
        const cut = (bill: string, box: BillBox, page?: number) =>
          Bills.cut(
            { orgId, agentId: finance, wakeupId },
            { bill, boxes: [box], ...(page === undefined ? {} : { page }) },
          );
        assert.include(yield* cut("B9", threeBoxes[0]!).pipe(Effect.flip), {
          reason: "not_found",
          message: "No bill B9 in this turn: B1, B2. Nothing was cut.",
        });
        assert.include(yield* cut("B1", threeBoxes[0]!, 1).pipe(Effect.flip), {
          message: "Only PDFs take a page number. Nothing was cut.",
        });
        assert.include(yield* cut("B1", [800, 0, 201, 100]).pipe(Effect.flip), {
          message: "Avalon Flow couldn't cut this page. Nothing was cut.",
        });
        yield* read({ bill: "B2", readable: false });
        assert.include(yield* cut("B2", threeBoxes[0]!).pipe(Effect.flip), {
          message: "B2 is already answered. Nothing was cut.",
        });
        yield* cut("B1", threeBoxes[0]!);
        assert.include(yield* read({ bill: "B1", readable: false }), {
          result: "B1 is already answered.",
        });
        assert.deepStrictEqual(
          (yield* billRows).map((row) => row.name),
          ["page.png", "single.png", "Photo 1 · bill 1 of 1"],
        );
        const sql = yield* SqlClient.SqlClient;
        assert.deepStrictEqual(
          yield* sql`SELECT name FROM avalon_bill_reads WHERE org_id = ${orgId} ORDER BY position`,
          [{ name: "page.png" }, { name: "Photo 1 · bill 1 of 1" }, { name: "single.png" }],
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect("a crop can be cut once more, but a crop of a crop must be read", () =>
    Effect.gen(function* () {
      yield* seed;
      const { wakeupId } = yield* firstCut;
      yield* endTurn(wakeupId);
      const two = yield* claimTurn(2);
      yield* Bills.cut(
        { orgId, agentId: finance, wakeupId: two.wakeupId },
        { bill: "B1", boxes: [threeBoxes[0]!] },
      );
      yield* endTurn(two.wakeupId);
      const three = yield* claimTurn(3);
      const attempt = yield* Bills.cut(
        { orgId, agentId: finance, wakeupId: three.wakeupId },
        { bill: "B1", boxes: [threeBoxes[0]!] },
      ).pipe(Effect.flip);
      assert.include(attempt, {
        message:
          "A crop of a crop can't be cut again. Use bill_read and leave unreadable fields blank. Nothing was cut.",
      });
      assert.include(yield* read({ bill: "B1", readable: false }), {
        result: "B1 saved as not read cleanly.",
      });
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "adding the same page twice is still one file, and identical crop bytes are already added",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const bytes = yield* Effect.promise(() => stripes().encode("png"));
        const added = yield* addPage(yield* upload("page.png", bytes));
        const again = yield* addPage(yield* upload("same.png", bytes), "again");
        assert.deepStrictEqual(again.added, []);
        assert.deepInclude(again.already[0], {
          sha256: added.added[0]!.sha256,
          batchId: added.batchId,
        });
        assert.lengthOf(yield* billRows, 1);
        const { wakeupId } = yield* claimTurn(1);
        yield* Bills.cut(
          { orgId, agentId: finance, wakeupId },
          { bill: "B1", boxes: [threeBoxes[0]!, threeBoxes[0]!] },
        );
        const list = yield* Bills.list(as(rhea), { orgId, batchId: added.batchId });
        assert.deepStrictEqual(
          list.bills.map((row) => row.file.name),
          ["Photo 1 · bill 1 of 2"],
        );
        assert.include((yield* card(added.batchId)).counts, { already: 1 });
      }).pipe(Effect.provide(layer)),
  );
});

describe("bill picture copies made after the answer", () => {
  /** The preview worker on a file system that stops at `step` until `go` opens (never, without). */
  const previewsHeldAt = (
    fs: FileSystem.FileSystem,
    step: "open" | "writeFile" | "rename",
    entered: Deferred.Deferred<void>,
    go?: Deferred.Deferred<void>,
  ) => {
    const hold = Deferred.succeed(entered, undefined).pipe(
      Effect.andThen(go === undefined ? Effect.never : Deferred.await(go)),
    );
    return Bills.previewLayer.pipe(
      Layer.provide(
        Layer.succeed(FileSystem.FileSystem, {
          ...fs,
          open: (...args: Parameters<typeof fs.open>) =>
            step === "open" ? hold.pipe(Effect.andThen(fs.open(...args))) : fs.open(...args),
          // Half the copy is on disk when the worker stops.
          writeFile: (...args: Parameters<typeof fs.writeFile>) =>
            step === "writeFile"
              ? fs
                  .writeFile(args[0], args[1].subarray(0, args[1].byteLength >> 1))
                  .pipe(Effect.andThen(hold), Effect.andThen(fs.writeFile(...args)))
              : fs.writeFile(...args),
          rename: (...args: Parameters<typeof fs.rename>) =>
            step === "rename" ? hold.pipe(Effect.andThen(fs.rename(...args))) : fs.rename(...args),
        }),
      ),
    );
  };
  const previewIds = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql<{ attachment: string; preview: string | null }>`SELECT
        attachment_id AS attachment, preview_id AS preview FROM avalon_bill_reads
      WHERE org_id = ${orgId} ORDER BY added_at, position`;
  });
  const countingCuts = () => {
    const count = { cuts: 0 };
    const tracer = Tracer.make({
      span: (options) => {
        if (options.name === "AvalonBills.cutBillPage") count.cuts++;
        return new Tracer.NativeSpan(options);
      },
    });
    return { count, tracer };
  };

  it.effect(
    "a stop while a copy is half written leaves no file and no id, and frees the permit",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const fs = yield* FileSystem.FileSystem;
        const { attachmentsDir } = yield* ServerConfig.ServerConfig;
        const entered = yield* Deferred.make<void>();
        const photo = yield* Effect.promise(() => billPhoto(2400, 1800));
        const attachment = yield* upload("half.jpg", photo, "image/jpeg");
        const held = yield* Effect.gen(function* () {
          const { batchId } = yield* addPage(attachment, "half-written");
          yield* Deferred.await(entered);
          const [row] = yield* previewIds;
          const path = billPhotoPreviewPath(attachmentsDir, row!.attachment)!;
          assert.isAbove(NodeFS.statSync(`${path}.part`).size, 0);
          return { path, batchId };
        }).pipe(Effect.provide(previewsHeldAt(fs, "writeFile", entered)));
        const { path: copy, batchId } = held;
        assert.deepStrictEqual(
          [NodeFS.existsSync(`${copy}.part`), NodeFS.existsSync(copy), yield* previewIds],
          [false, false, [{ attachment: (yield* previewIds)[0]!.attachment, preview: null }]],
        );
        assert.isUndefined((yield* Bills.list(as(rhea), { orgId, batchId })).bills[0]!.preview);
        // The permit came back with the stop: the reader's turn makes the copy itself.
        yield* claimTurn(1);
        const [row] = yield* previewIds;
        assert.strictEqual(row!.preview, billPhotoPreviewId(row!.attachment));
        assert.isTrue(NodeFS.existsSync(copy));
      }).pipe(Effect.provide(services)),
  );

  it.effect.each(["while its copy is drawn", "before its copy starts"] as const)(
    "a bill whose file is deleted %s gets no copy and no copy id",
    (when) =>
      Effect.gen(function* () {
        yield* seed;
        const fs = yield* FileSystem.FileSystem;
        const sql = yield* SqlClient.SqlClient;
        const { attachmentsDir } = yield* ServerConfig.ServerConfig;
        const entered = yield* Deferred.make<void>();
        const go = yield* Deferred.make<void>();
        const photo = yield* Effect.promise(() => billPhoto(2400, 1800));
        const attachment = yield* upload("deleted.jpg", photo, "image/jpeg");
        const { batchId } = yield* Effect.gen(function* () {
          const added = yield* addPage(attachment, "deleted");
          yield* Deferred.await(entered);
          // Rhea clears the chat with Finance: the card's file goes, as AvalonChatService does it.
          const [row] = yield* previewIds;
          yield* sql`DELETE FROM avalon_message_attachments
            WHERE org_id = ${orgId} AND attachment_id = ${row!.attachment}`;
          yield* (yield* AttachmentStore.AvalonAttachmentStore).remove([row!.attachment]);
          yield* Deferred.succeed(go, undefined);
          yield* (yield* Bills.AvalonBillPreviews).drain;
          return added;
        }).pipe(
          Effect.provide(
            previewsHeldAt(fs, when === "before its copy starts" ? "open" : "rename", entered, go),
          ),
        );
        const [row] = yield* previewIds;
        const copy = billPhotoPreviewPath(attachmentsDir, row!.attachment)!;
        assert.deepStrictEqual(
          [row!.preview, NodeFS.existsSync(copy), NodeFS.existsSync(`${copy}.part`)],
          [null, false, false],
        );
        assert.isUndefined((yield* Bills.list(as(rhea), { orgId, batchId })).bills[0]!.preview);
      }).pipe(Effect.provide(services)),
  );

  it.effect("two adds at once each get their own copies, made once", () =>
    Effect.gen(function* () {
      yield* seed;
      const photo = yield* Effect.promise(() => billPhoto(2400, 1800));
      const files = yield* Effect.forEach([0, 1, 2, 3], (n) =>
        upload(`two-${n}.jpg`, Buffer.concat([photo, Buffer.from([n])]), "image/jpeg"),
      );
      const { count, tracer } = countingCuts();
      yield* Effect.all(
        [
          Bills.add(
            as(rhea),
            { orgId, attachments: files.slice(0, 2), clientRequestId: "a" },
            TEST_UPLOAD_OWNER,
          ),
          Bills.add(
            as(rhea),
            { orgId, attachments: files.slice(2), clientRequestId: "b" },
            TEST_UPLOAD_OWNER,
          ),
        ],
        { concurrency: 2 },
      ).pipe(Effect.withTracer(tracer));
      yield* (yield* Bills.AvalonBillPreviews).drain;
      const { attachmentsDir } = yield* ServerConfig.ServerConfig;
      const ids = yield* previewIds;
      assert.deepStrictEqual(
        ids.map(({ attachment, preview }) => [
          preview === billPhotoPreviewId(attachment),
          NodeFS.existsSync(billPhotoPreviewPath(attachmentsDir, attachment)!),
        ]),
        [
          [true, true],
          [true, true],
          [true, true],
          [true, true],
        ],
      );
      assert.strictEqual(count.cuts, 4);
      // The reader's turns find the copies made: nothing is cut twice.
      const { wakeupId } = yield* claimTurn(1).pipe(Effect.withTracer(tracer));
      yield* endTurn(wakeupId);
      yield* claimTurn(2).pipe(Effect.withTracer(tracer));
      assert.strictEqual(count.cuts, 4);
    }).pipe(Effect.provide(layer)),
  );

  it.effect.each(["before", "while", "after"] as const)(
    "a turn that starts %s its copy is made is shown the same picture bytes",
    (when) =>
      Effect.gen(function* () {
        yield* seed;
        const fs = yield* FileSystem.FileSystem;
        const { attachmentsDir } = yield* ServerConfig.ServerConfig;
        const photo = yield* Effect.promise(() => billPhoto(2400, 1800));
        const { outcome } = yield* cutBillPage({ kind: "photo", bytes: photo, boxes: [] });
        assert.strictEqual(outcome._tag, "cut");
        const expected = Buffer.from((outcome as { preview: Uint8Array }).preview);
        const entered = yield* Deferred.make<void>();
        const go = yield* Deferred.make<void>();
        const started = yield* Deferred.make<void>();
        const { count, tracer } = countingCuts();
        const turn = Effect.gen(function* () {
          const { events } = yield* claimTurn(1);
          const bills = events.filter((one) => one._tag === "bills.read");
          const shown = (yield* billTurn(orgId, bills[0]!))!;
          return yield* (yield* AvalonTurnContent).prepare({
            ...shown,
            billPhotos: billPhotoMode(bills),
          });
        });
        const model = yield* Effect.gen(function* () {
          yield* addPage(yield* upload("when.jpg", photo, "image/jpeg"), "when");
          if (when === "after") {
            yield* Deferred.succeed(go, undefined);
            yield* (yield* Bills.AvalonBillPreviews).drain;
            return yield* turn;
          }
          yield* Deferred.await(entered);
          if (when === "before") return yield* turn;
          // The copy is drawn and about to land when the turn starts reading its photo.
          const reading = yield* turn.pipe(
            Effect.provideService(FileSystem.FileSystem, {
              ...fs,
              open: (...args: Parameters<typeof fs.open>) =>
                Deferred.succeed(started, undefined).pipe(Effect.andThen(fs.open(...args))),
            }),
            Effect.forkChild,
          );
          yield* Deferred.await(started);
          yield* Deferred.succeed(go, undefined);
          return yield* Fiber.join(reading);
        }).pipe(
          Effect.provide(
            when === "before"
              ? previewsHeldAt(fs, "open", entered)
              : previewsHeldAt(fs, "rename", entered, go),
          ),
          Effect.withTracer(tracer),
        );
        assert.lengthOf(model.attachments, 1);
        const sent = resolveAttachmentPathById({
          attachmentsDir,
          attachmentId: model.attachments[0]!.id,
        })!;
        assert.isTrue(Buffer.from(NodeFS.readFileSync(sent)).equals(expected));
        assert.strictEqual(count.cuts, 1);
      }).pipe(Effect.provide(services)),
  );

  it.effect.each(["first", "middle", "last", "all"] as const)(
    "a damaged photo %s in a group is told unreadable, and the B-numbers follow the survivors",
    (where) =>
      Effect.gen(function* () {
        yield* seed;
        const jpeg = yield* Effect.promise(() => createCanvas(400, 300).encode("jpeg", 90));
        const damaged = (n: number) =>
          where === "all" ||
          (where === "first" && n === 1) ||
          (where === "middle" && n === 2) ||
          (where === "last" && n === 3);
        const files = yield* Effect.forEach([1, 2, 3], (n) =>
          damaged(n)
            ? upload(
                `IMG_000${n}.png`,
                Buffer.from(`89504e470d0a1a0a0000000d49484452000001900000012c0${n}`, "hex"),
              )
            : upload(
                `IMG_000${n}.jpg`,
                Buffer.concat([jpeg, Buffer.alloc(5 * 1024 * 1024, n)]),
                "image/jpeg",
              ),
        );
        const added = yield* Bills.add(
          as(rhea),
          { orgId, attachments: files, clientRequestId: `damaged-${where}` },
          TEST_UPLOAD_OWNER,
        );
        const survivors = [1, 2, 3].filter((n) => !damaged(n));
        const { wakeupId, events } = yield* claimTurn(1);
        const turns = events.filter((one) => one._tag === "bills.read");
        if (survivors.length === 0) {
          assert.lengthOf(turns, 0);
        } else {
          assert.lengthOf(turns, 1);
          const turn = (yield* billTurn(orgId, turns[0]!))!;
          const model = yield* (yield* AvalonTurnContent).prepare({
            ...turn,
            billPhotos: billPhotoMode(turns),
          });
          const listed = (yield* Bills.list(as(rhea), { orgId, batchId: added.batchId })).bills;
          assert.deepStrictEqual(
            turn.ids,
            survivors.map((_, index) => `B${index + 1}`),
          );
          // The prompt's pictures are the survivors' own copies, in order.
          assert.deepStrictEqual(
            model.attachments.map(({ id }) => id),
            survivors.map((n) => billPhotoPreviewId(listed[n - 1]!.file.attachmentId)),
          );
          for (const [index, n] of survivors.entries())
            yield* read({
              bill: `B${index + 1}`,
              vendor: "Inkspot Cloud",
              amount: String(n),
              currency: "INR",
              date: "2026-11-19",
            });
        }
        yield* endTurn(wakeupId);
        const { bills } = yield* Bills.list(as(rhea), { orgId, batchId: added.batchId });
        assert.deepStrictEqual(
          bills.map(({ state, problem, read }) => [state, problem, read.amount]),
          [1, 2, 3].map((n) =>
            damaged(n)
              ? ["unreadable", "Avalon Flow could not read this one", undefined]
              : ["read", undefined, String(n)],
          ),
        );
        assert.strictEqual((yield* card(added.batchId)).status, "done");
      }).pipe(Effect.provide(layer)),
  );

  it.effect("a bill brought back on a new file drops its old copy id", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const previews = yield* Bills.AvalonBillPreviews;
      const photo = yield* Effect.promise(() => billPhoto(2400, 1800));
      yield* addPage(yield* upload("first.jpg", photo, "image/jpeg"), "first");
      yield* previews.drain;
      const [first] = yield* previewIds;
      assert.strictEqual(first!.preview, billPhotoPreviewId(first!.attachment));
      // Its chat is cleared, so the same bytes added again bring the bill back on the new file.
      yield* sql`DELETE FROM avalon_message_attachments
        WHERE org_id = ${orgId} AND attachment_id = ${first!.attachment}`;
      yield* addPage(yield* upload("again.jpg", photo, "image/jpeg"), "again");
      const [again] = yield* previewIds;
      assert.notStrictEqual(again!.attachment, first!.attachment);
      assert.isNull(again!.preview);
      yield* previews.drain;
      assert.deepStrictEqual(yield* previewIds, [
        { attachment: again!.attachment, preview: billPhotoPreviewId(again!.attachment) },
      ]);
      assert.deepStrictEqual(
        yield* sql`SELECT 1 FROM avalon_bill_reads WHERE preview_id = ${first!.preview}`,
        [],
      );
    }).pipe(Effect.provide(layer)),
  );
});

describe("SpaceEngine bills target", () => {
  const customSpaceYaml = (currency: "own" | "home") => `space: clinic_costs
name: Clinic Costs
kinds:
  supplier_bills:
    title: heading
    currency: ${currency}
    fields:
      heading: { type: text, need: true }
      payee: { type: text, need: true }
      total: { type: money, need: true, signed: true }
      bill_date: { type: date, need: true }
      bucket: { type: choice, of: [supplies, lab, rent] }
      scan: { type: file }
      memo: { type: text }
    stages: { open: {}, cancelled: {} }
    moves:
      cancel: { from: [open], to: cancelled }
    done: "stage = 'cancelled'"
    takes: { bills: { title: heading, amount: total, day: bill_date, from: payee, file: scan, category: bucket, notes: memo, void_move: cancel } }
figures:
  total_bills: "sum(supplier_bills.total where stage = 'open')"
roles:
  viewer:
    supplier_bills: { see: "stage = 'open'", do: [] }
  clerk:
    supplier_bills: { see: "stage = 'open'", do: [add] }
`;

  it.effect(
    "keeps bills in any custom Space declaring takes.bills with zero knowledge of spending",
    () =>
      Effect.gen(function* () {
        // Long enough to tell an agent what to do; a plain name is not.
        const vendor = "Apex Diagnostics and Imaging Centre, second floor, beside the old mill";
        yield* seedBaseOnly("INR");
        const store = yield* SpaceRecords.SpaceRecords;
        const published = yield* store.publish(orgId, {
          sources: [{ space: "clinic_costs", version: 1, body: customSpaceYaml("own") }],
          over: 0,
          checkId: "clinic-seed",
          by: rhea,
        });
        assert.isTrue(published.ok);

        const added = yield* Bills.add(
          as(rhea),
          {
            orgId,
            attachments: [yield* upload("lab.png", "lab-bill")],
            clientRequestId: "clinic-1",
          },
          TEST_UPLOAD_OWNER,
        );
        const { wakeupId, events } = yield* claimTurn(1);
        const turn = yield* billTurn(
          orgId,
          events.find((event) => event._tag === "bills.read")!,
        );
        assert.include(turn!.text, "supplies, lab, rent");
        yield* read({
          bill: "B1",
          vendor,
          date: "2026-11-18",
          amount: "450.50",
          currency: "INR",
          category: "lab",
        });
        yield* endTurn(wakeupId);

        // Unkept bill counts nowhere in Space figures or records.
        assert.deepStrictEqual(yield* spaceExpenses("supplier_bills"), []);
        assert.deepStrictEqual(yield* spaceFigure("clinic_costs__total_bills"), {});

        const kept = yield* Bills.keepRead(as(rhea), {
          orgId,
          batchId: added.batchId,
          clientRequestId: "keep-clinic-1",
        });
        assert.deepStrictEqual(kept.skipped, []);
        assert.lengthOf(kept.kept, 1);
        const recordId = kept.kept[0]!;
        assert.isTrue(recordId.startsWith("supplier_bills:"));

        const rows = yield* spaceExpenses("supplier_bills");
        assert.lengthOf(rows, 1);
        assert.strictEqual(rows[0]!.id, recordId);
        assert.strictEqual(rows[0]!.cells.payee, vendor);
        assert.strictEqual(rows[0]!.cells.total, 45050);
        assert.strictEqual(rows[0]!.cells.bill_date, "2026-11-18");
        assert.strictEqual(rows[0]!.cells.bucket, "lab");
        assert.isString(rows[0]!.cells.scan);
        assert.deepStrictEqual(yield* spaceFigure("clinic_costs__total_bills"), { INR: 45050 });

        const history = yield* store.history(orgId, yield* ownerWho, recordId);
        assert.strictEqual(history?.[0]?.by, rhea);
        assert.strictEqual(history?.[0]?.via, "rpc:avalon.bills.keepRead");
        // What a bill says was written by whoever sent it.
        assert.lengthOf(yield* outsideIn(store, orgId, yield* ownerWho, [recordId]), 1);
      }).pipe(Effect.provide(layer)),
  );

  // Bills here are posted: once kept they can only be reversed.
  const postedYaml = `space: clinic_costs
name: Clinic Costs
kinds:
  supplier_bills:
    posted: true
    title: heading
    currency: own
    fields:
      heading: { type: text, need: true }
      payee: { type: text, need: true }
      total: { type: money, need: true }
      bill_date: { type: date, need: true }
    same: [payee, total]
    rules:
      stopped: { say: "We no longer buy from Slate Labs.", is: "payee != 'Slate Labs'" }
    takes: { bills: { title: heading, amount: total, day: bill_date, from: payee } }
`;
  const seedPosted = Effect.gen(function* () {
    yield* seedBaseOnly("INR");
    const store = yield* SpaceRecords.SpaceRecords;
    const published = yield* store.publish(orgId, {
      sources: [{ space: "clinic_costs", version: 1, body: postedYaml }],
      over: 0,
      checkId: "clinic-posted",
      by: rhea,
    });
    assert.isTrue(published.ok, published.ok ? "" : published.say);
  });
  const clinicBill = Effect.fn("BillsTest.clinicBill")(function* (
    n: number,
    date: string,
    readable = true,
  ) {
    const added = yield* Bills.add(
      as(rhea),
      {
        orgId,
        attachments: [yield* upload(`lab-${n}.png`, `lab-${n}`)],
        clientRequestId: `lab-${n}`,
      },
      TEST_UPLOAD_OWNER,
    );
    const { wakeupId } = yield* claimTurn(n);
    const figures = { vendor: "Apex Diagnostics", date, amount: "450", currency: "INR" };
    yield* read({ bill: "B1", readable, ...(readable ? figures : { vendor: figures.vendor }) });
    yield* endTurn(wakeupId);
    const keep = Bills.keepRead(as(rhea), {
      orgId,
      batchId: added.batchId,
      clientRequestId: `keep-${n}`,
    });
    const shown = Bills.list(as(rhea), { orgId, batchId: added.batchId }).pipe(
      Effect.map(({ bills }) => bills[0]!),
    );
    return { keep, shown, figures };
  });

  it.effect("what a Space calls the same bill is kept twice only when a person says so", () =>
    Effect.gen(function* () {
      yield* seedPosted;
      const first = yield* clinicBill(1, "2026-11-17");
      const recorded = (yield* first.keep).kept[0]!;

      const second = yield* clinicBill(2, "2026-11-18");
      assert.strictEqual((yield* second.shown).state, "read");
      const answer = yield* second.keep;
      assert.deepStrictEqual(answer.kept, []);
      assert.strictEqual(answer.skipped[0]?.why, "It looks like an expense already recorded.");
      const shown = yield* second.shown;
      assert.strictEqual(shown.state, "duplicate");
      assert.strictEqual(shown.duplicateOf?.key, recorded);

      const typed = yield* clinicBill(3, "2026-11-19", false);
      const entered = yield* Bills.keepEntered(as(rhea), {
        orgId,
        sha256: (yield* typed.shown).sha256,
        clientRequestId: "typed",
        entered: typed.figures,
      });
      assert.deepStrictEqual(entered, { duplicateOf: recorded });
      assert.lengthOf(yield* spaceExpenses("supplier_bills"), 1);

      yield* Bills.addAnyway(as(rhea), {
        orgId,
        sha256: shown.sha256,
        clientRequestId: "different",
      });
      assert.lengthOf(yield* spaceExpenses("supplier_bills"), 2);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a Space's rule holds back only the bill it is about, and says why", () =>
    Effect.gen(function* () {
      yield* seedPosted;
      const added = yield* Bills.add(
        as(rhea),
        {
          orgId,
          attachments: [yield* upload("slate.png", "slate"), yield* upload("apex.png", "apex")],
          clientRequestId: "two",
        },
        TEST_UPLOAD_OWNER,
      );
      const { wakeupId } = yield* claimTurn(1);
      const bill = { date: "2026-11-18", amount: "450", currency: "INR" };
      yield* read({ bill: "B1", ...bill, vendor: "Slate Labs" });
      yield* read({ bill: "B2", ...bill, vendor: "Apex Diagnostics" });
      yield* endTurn(wakeupId);
      const answer = yield* Bills.keepRead(as(rhea), {
        orgId,
        batchId: added.batchId,
        clientRequestId: "keep-two",
      });
      assert.lengthOf(answer.kept, 1);
      assert.deepStrictEqual(
        answer.skipped.map(({ why }) => why),
        ["We no longer buy from Slate Labs."],
      );
      assert.lengthOf(yield* spaceExpenses("supplier_bills"), 1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a bill recorded by hand after it was read isn't kept a second time", () =>
    Effect.gen(function* () {
      yield* seedPosted;
      const bill = yield* clinicBill(1, "2026-11-18");
      const store = yield* SpaceRecords.SpaceRecords;
      const byHand = yield* store.act(orgId, yield* ownerWho, {
        requestId: "by-hand",
        via: "test",
        commands: [
          {
            do: "add",
            kind: "supplier_bills",
            with: {
              currency: "INR",
              heading: "Lab work",
              payee: "APEX diagnostics",
              total: { minor: 45000, currency: "INR" },
              bill_date: "2026-11-18",
            },
          },
        ],
      });
      assert.isTrue("ok" in byHand);
      assert.deepStrictEqual((yield* bill.keep).kept, []);
      assert.strictEqual((yield* bill.shown).state, "duplicate");
      assert.lengthOf(yield* spaceExpenses("supplier_bills"), 1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a teammate's record with a bill's own file answers it until it is taken back", () =>
    Effect.gen(function* () {
      yield* seedBaseOnly("INR");
      const store = yield* SpaceRecords.SpaceRecords;
      yield* store.publish(orgId, {
        sources: [{ space: "clinic_costs", version: 1, body: customSpaceYaml("own") }],
        over: 0,
        checkId: "clinic-held",
        by: rhea,
      });
      yield* store.setRoles(orgId, {
        space: "clinic_costs",
        person: zoya,
        roles: ["clerk"],
        by: rhea,
      });
      const { batchId } = yield* Bills.add(
        as(rhea),
        {
          orgId,
          attachments: [yield* upload("read.png", "read"), yield* upload("blurred.png", "blurred")],
          clientRequestId: "held",
        },
        TEST_UPLOAD_OWNER,
      );
      const { wakeupId } = yield* claimTurn(1);
      const figures = { date: "2026-11-18", amount: "450", currency: "INR" };
      yield* read({ bill: "B1", vendor: "Apex Diagnostics", ...figures });
      yield* read({ bill: "B2", readable: false });
      yield* endTurn(wakeupId);
      const bills = Bills.list(as(rhea), { orgId, batchId }).pipe(Effect.map((all) => all.bills));
      const was = (yield* bills).map((bill) => [bill.state, bill.problem]);
      assert.deepStrictEqual((yield* card(batchId)).awaiting, [rhea]);

      const hub = yield* AvalonChatHub.AvalonChatHub;
      const redrawn = Effect.fnUntraced(function* <A, E, R>(change: Effect.Effect<A, E, R>) {
        const drawn = yield* (yield* hub.subscribeAll).pipe(
          Stream.filter((event) => event.type === "widget.updated"),
          Stream.runHead,
          Effect.forkScoped({ startImmediately: true }),
        );
        const done = yield* change;
        yield* Fiber.join(drawn);
        return done;
      });
      yield* Bills.followRecords(orgId).pipe(Effect.forkScoped({ startImmediately: true }));

      // Zoya's own upload of the same photos: other ids in Files, the same bytes.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_files (org_id, file_id, serial, kind, parent_id, name, name_key,
          disk_name, disk_key, sha256, created_at, changed_at, changed_by_kind)
        SELECT org_id, 'F-' || (900 + position), 900 + position, 'file', 'F-1', name, name,
          name, name, sha256, ${NOW}, ${NOW}, 'person'
        FROM avalon_bill_reads WHERE org_id = ${orgId}`;
      const files = ["F-900", "F-901"];
      const clerk = yield* store.who(orgId, { id: zoya, owner: false });
      const typed = yield* redrawn(
        store.act(orgId, clerk, {
          requestId: "typed",
          via: "rpc",
          newFiles: new Set(files),
          commands: files.map((scan, n) => ({
            do: "add",
            kind: "supplier_bills",
            with: {
              currency: "INR",
              heading: `Lab ${n}`,
              payee: "Apex lab",
              total: { minor: 45_000 + n, currency: "INR" },
              bill_date: "2026-11-18",
              scan,
            },
          })),
        }),
      );
      const made = "ok" in typed ? typed.wrote.map((one) => one.id) : [];
      assert.deepStrictEqual(
        (yield* bills).map((bill) => [bill.state, bill.expense?.key, bill.problem]),
        made.map((id) => ["kept", id, undefined]),
      );
      const drawn = yield* card(batchId);
      assert.deepStrictEqual([drawn.text, drawn.awaiting], ["2 kept.", []]);
      assert.isNotNull(drawn.closed);
      const keep = (clientRequestId: string) =>
        Bills.keepRead(as(rhea), { orgId, batchId, clientRequestId });
      assert.deepStrictEqual(yield* keep("again"), { kept: [], skipped: [] });
      assert.lengthOf(yield* spaceExpenses("supplier_bills"), 2);

      yield* redrawn(
        store.takeBack(orgId, yield* ownerWho, {
          via: "rpc",
          records: made.map((id) => ({ id, rev: 1 })),
        }),
      );
      assert.deepStrictEqual(
        (yield* bills).map((bill) => [bill.state, bill.problem]),
        was,
      );
      assert.lengthOf((yield* keep("after")).kept, 1);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect("gives plain answers when no Space takes bills or the Space is paused", () =>
    Effect.gen(function* () {
      yield* seedBaseOnly("INR");
      const file = yield* upload("no-space.png", "bill");
      const noSpace = yield* Bills.add(
        as(rhea),
        { orgId, attachments: [file], clientRequestId: "no-space" },
        TEST_UPLOAD_OWNER,
      ).pipe(Effect.flip);
      assert.strictEqual(noSpace.message, "No Space is set up to take bills yet.");

      const store = yield* SpaceRecords.SpaceRecords;
      yield* store.publish(orgId, {
        sources: [{ space: "clinic_costs", version: 1, body: customSpaceYaml("own") }],
        over: 0,
        checkId: "clinic-pause",
        by: rhea,
      });
      yield* store.pause(orgId, "clinic_costs", true, rhea);
      const paused = yield* Bills.add(
        as(rhea),
        { orgId, attachments: [yield* upload("paused.png", "bill-p")], clientRequestId: "paused" },
        TEST_UPLOAD_OWNER,
      ).pipe(Effect.flip);
      assert.include(paused.message, "Clinic Costs is paused");
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "gives a plain answer for wrong currency when the target kind only keeps home currency",
    () =>
      Effect.gen(function* () {
        yield* seedBaseOnly("INR");
        const store = yield* SpaceRecords.SpaceRecords;
        yield* store.publish(orgId, {
          sources: [{ space: "clinic_costs", version: 1, body: customSpaceYaml("home") }],
          over: 0,
          checkId: "clinic-home",
          by: rhea,
        });
        const added = yield* Bills.add(
          as(rhea),
          { orgId, attachments: [yield* upload("eur.png", "eur-bill")], clientRequestId: "eur-1" },
          TEST_UPLOAD_OWNER,
        );
        const { wakeupId } = yield* claimTurn(1);
        yield* read({
          bill: "B1",
          vendor: "Berlin Lab",
          date: "2026-11-18",
          amount: "90.00",
          currency: "EUR",
        });
        yield* endTurn(wakeupId);

        const listed = yield* Bills.list(as(rhea), { orgId, batchId: added.batchId });
        assert.strictEqual(listed.bills[0]!.state, "unreadable");
        assert.strictEqual(
          listed.bills[0]!.problem,
          "Clinic Costs only keeps amounts in INR, not EUR.",
        );
        const enteredErr = yield* Bills.keepEntered(as(rhea), {
          orgId,
          sha256: listed.bills[0]!.sha256,
          clientRequestId: "fix-eur",
          entered: { vendor: "Berlin Lab", date: "2026-11-18", amount: "90.00", currency: "EUR" },
        }).pipe(Effect.flip);
        assert.strictEqual(enteredErr.message, "Clinic Costs only keeps amounts in INR, not EUR.");
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a teammate hands bills over only with a role that adds them, and an owner keeps them",
    () =>
      Effect.gen(function* () {
        yield* seedBaseOnly("INR");
        const store = yield* SpaceRecords.SpaceRecords;
        yield* store.publish(orgId, {
          sources: [{ space: "clinic_costs", version: 1, body: customSpaceYaml("own") }],
          over: 0,
          checkId: "clinic-roles",
          by: rhea,
        });

        // Member with no role is refused.
        const noRole = yield* Bills.add(
          as(zoya),
          { orgId, attachments: [yield* upload("z1.png", "z1")], clientRequestId: "z-no-role" },
          TEST_UPLOAD_OWNER,
        ).pipe(Effect.flip);
        assert.strictEqual(noRole.reason, "not_allowed");
        assert.strictEqual(noRole.message, "You can't add bills to Clinic Costs.");

        // Member with view-only role is still refused.
        yield* store.setRoles(orgId, {
          space: "clinic_costs",
          person: zoya,
          roles: ["viewer"],
          by: rhea,
        });
        const viewOnly = yield* Bills.add(
          as(zoya),
          { orgId, attachments: [yield* upload("z2.png", "z2")], clientRequestId: "z-view" },
          TEST_UPLOAD_OWNER,
        ).pipe(Effect.flip);
        assert.strictEqual(viewOnly.reason, "not_allowed");
        assert.strictEqual(viewOnly.message, "You can't add bills to Clinic Costs.");

        // Member with clerk role (do: [add]) hands bills over; an owner keeps them.
        yield* store.setRoles(orgId, {
          space: "clinic_costs",
          person: zoya,
          roles: ["clerk"],
          by: rhea,
        });
        const added = yield* Bills.add(
          as(zoya),
          { orgId, attachments: [yield* upload("z3.png", "z3")], clientRequestId: "z-clerk" },
          TEST_UPLOAD_OWNER,
        );
        const { wakeupId } = yield* claimTurn(1);
        yield* read({
          bill: "B1",
          vendor: "Glove Supply",
          date: "2026-11-18",
          amount: "120",
          currency: "INR",
        });
        yield* endTurn(wakeupId);

        const handed = yield* card(added.batchId);
        assert.isNull(handed.closed);
        assert.deepStrictEqual(handed.awaiting, []);

        const keep = { orgId, batchId: added.batchId, clientRequestId: "z-keep" };
        const refused = yield* Bills.keepRead(as(zoya), keep).pipe(Effect.flip);
        assert.strictEqual(refused.message, "Only an owner can do that.");
        assert.deepStrictEqual(yield* spaceExpenses("supplier_bills"), []);
        const kept = yield* Bills.keepRead(as(rhea), keep);
        assert.lengthOf(kept.kept, 1);
        const history = yield* store.history(orgId, yield* ownerWho, kept.kept[0]!);
        assert.strictEqual(history?.[0]?.by, rhea);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "detects duplicates against Space records, and voids one with only the payment it was kept with",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const store = yield* SpaceRecords.SpaceRecords;

        // Keep one bill into starter Spending Space.
        const first = yield* Bills.add(
          as(rhea),
          { orgId, attachments: [yield* upload("a.png", "bill-a")], clientRequestId: "dup-1" },
          TEST_UPLOAD_OWNER,
        );
        const t1 = yield* claimTurn(1);
        yield* read({
          bill: "B1",
          vendor: "Harbor Cafe",
          date: "2026-11-18",
          amount: "500",
          currency: "INR",
          category: "meals",
        });
        yield* endTurn(t1.wakeupId);
        const kept = yield* Bills.keepRead(as(rhea), {
          orgId,
          batchId: first.batchId,
          clientRequestId: "keep-dup-1",
        });
        const existingId = kept.kept[0]!;
        assert.deepStrictEqual(yield* spaceFigure("spending__spent"), { INR: 50000 });

        // Upload a different photo of the same bill -> detected as duplicate of existingId.
        const second = yield* Bills.add(
          as(rhea),
          { orgId, attachments: [yield* upload("b.png", "bill-b")], clientRequestId: "dup-2" },
          TEST_UPLOAD_OWNER,
        );
        const t2 = yield* claimTurn(2);
        yield* read({
          bill: "B1",
          vendor: "Harbor Cafe",
          date: "2026-11-18",
          amount: "500",
          currency: "INR",
          category: "meals",
        });
        yield* endTurn(t2.wakeupId);
        const listed = yield* Bills.list(as(rhea), { orgId, batchId: second.batchId });
        assert.strictEqual(listed.bills[0]!.state, "duplicate");
        assert.strictEqual(listed.bills[0]!.duplicateOf?.key, existingId);

        // Add anyway writes a second record into Spending.
        const anyway = yield* Bills.addAnyway(as(rhea), {
          orgId,
          sha256: listed.bills[0]!.sha256,
          clientRequestId: "anyway-1",
        });
        assert.notStrictEqual(anyway.expense, existingId);
        assert.deepStrictEqual(yield* spaceFigure("spending__spent"), { INR: 100000 });

        const target = yield* requireBillTarget(orgId);
        const owner = yield* ownerWho;
        const asKept = (id: string) => ({ recordId: id, rev: 1 });
        yield* voidBillRecord(orgId, owner, target, asKept(existingId), "void-1", "bill:duplicate");
        assert.deepStrictEqual(yield* spaceFigure("spending__spent"), { INR: 50000 });
        assert.deepStrictEqual(yield* spaceFigure("spending__to_pay"), {});

        // A payment recorded since is somebody's own word, so it holds the second one.
        const [payment] = yield* spaceExpenses("money_out");
        const again = yield* store.act(orgId, owner, {
          requestId: "pay-1",
          via: "test",
          commands: [
            { do: "reverse", id: payment!.id },
            {
              do: "add",
              kind: "money_out",
              with: {
                expense: anyway.expense,
                how: "company paid",
                amount: { minor: 50000, currency: "INR" },
                paid_on: "2026-11-19",
              },
            },
          ],
        });
        assert.isTrue("ok" in again);
        assert.isFalse(yield* canVoidBillRecord(orgId, owner, target, asKept(anyway.expense)));
      }).pipe(Effect.provide(layer)),
  );

  it.effect("a bill and its payment are kept together, or neither when a rule refuses it", () =>
    Effect.gen(function* () {
      yield* seedBaseOnly("INR");
      const store = yield* SpaceRecords.SpaceRecords;
      const published = yield* store.publish(orgId, {
        sources: [
          {
            space: "clinic_costs",
            version: 1,
            body: `space: clinic_costs
name: Clinic Costs
kinds:
  supplier_bills:
    title: payee
    currency: own
    fields:
      payee: { type: text, need: true }
      total: { type: money, need: true }
      bill_date: { type: date }
      kept_by: { type: text }
    values:
      usual_way: "if(blank(kept_by), 'cash', 'cheque')"
    done: "blank(payee)"
    takes: { bills: { amount: total, day: bill_date, from: payee, notes: kept_by, payment: outgoings } }
  outgoings:
    posted: true
    title: paid
    currency: bill
    fields:
      bill: { type: link, to: supplier_bills, need: true }
      way: { type: choice, of: [cash, cheque], need: true, suggest: "bill.usual_way" }
      sum: { type: money, need: true }
      fee: { type: money }
      paid: { type: date, need: true }
    only_if: { say: "That day is closed.", is: "paid >= today - 10" }
figures:
  gone: "sum(outgoings.sum on paid)"
roles:
  clerk:
    supplier_bills: { see: all, do: [add] }
`,
          },
        ],
        over: 0,
        checkId: "clinic-paid",
        by: rhea,
      });
      assert.deepStrictEqual(published, { ok: true, definition: 1 });
      yield* store.setRoles(orgId, {
        space: "clinic_costs",
        person: zoya,
        roles: ["clerk"],
        by: rhea,
      });
      const target = yield* requireBillTarget(orgId);
      const keep = (requestId: string, who: Who, day: string, isPaid = true) =>
        createBillRecord(orgId, who, target, {
          requestId,
          via: "test",
          title: "Apex",
          vendor: "Apex",
          day,
          money: { minor: 45_000, currency: "INR" },
          attachmentId: "none",
          ...(isPaid ? { paid: true as const } : {}),
          different: "all",
        });
      const outgoings = Effect.map(spaceExpenses("outgoings"), (rows) =>
        rows.map(({ cells }) => [cells.bill, cells.way, cells.sum, cells.fee, cells.paid]),
      );
      const owner = yield* ownerWho;
      const refused = yield* keep("closed", owner, "2026-10-30").pipe(Effect.flip);
      assert.include(refused, { reason: "invalid_state", message: "That day is closed." });
      assert.deepStrictEqual(yield* spaceExpenses("supplier_bills"), []);

      const first = yield* keep("open", owner, "2026-11-18");
      const paid = [["supplier_bills:1", "cash", { INR: 45_000 }, null, "2026-11-18"]];
      assert.deepStrictEqual(first, { made: "supplier_bills:1" });
      assert.deepStrictEqual(yield* outgoings, paid);
      assert.deepStrictEqual(yield* keep("open", owner, "2026-11-18"), first);
      assert.deepStrictEqual(yield* outgoings, paid);

      // A clerk can file a payable, but cannot silently turn a paid receipt into one.
      const clerk = yield* store.who(orgId, { id: zoya, owner: false });
      const noPayment = yield* keep("clerk", clerk, "2026-11-19").pipe(Effect.flip);
      assert.include(noPayment, {
        reason: "invalid_state",
        message: "The payment could not be recorded. Check the bill and your access to payments.",
      });
      assert.lengthOf(yield* spaceExpenses("supplier_bills"), 1);
      assert.deepStrictEqual(yield* outgoings, paid);
      assert.property(yield* keep("clerk-unpaid", clerk, "2026-11-19", false), "made");
      assert.lengthOf(yield* spaceExpenses("supplier_bills"), 2);
      assert.deepStrictEqual(yield* outgoings, paid);
    }).pipe(Effect.provide(layer)),
  );
});
