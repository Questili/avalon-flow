import { KIN_ATTACHMENT_TILE_EDGE } from "@t3tools/contracts";
import {
  IMAGE_DIMENSIONS_HEADER_BYTES,
  readImageDimensions,
} from "@t3tools/shared/imageDimensions";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Semaphore from "effect/Semaphore";
import { cutBillPage } from "../work/billCutter.ts";
import { TILE_MAX_PIXELS } from "../work/billCutterProtocol.ts";

const MAX_BYTES = 16 * 1024 * 1024;
const tileWrites = Semaphore.makeUnsafe(1);

export const attachmentTilePath = (path: string) =>
  `${path}.tile-${KIN_ATTACHMENT_TILE_EDGE}-v1.webp`;

export const attachmentTile = Effect.fn("KinAttachment.tile")(
  function* (source: string) {
    if (!/\.(?:jpe?g|png)$/i.test(source)) return null;
    const fs = yield* FileSystem.FileSystem;
    const target = attachmentTilePath(source);
    if (yield* fs.exists(target)) return target;

    return yield* tileWrites.withPermit(
      Effect.gen(function* () {
        if (yield* fs.exists(target)) return target;
        const bytes = yield* fs.open(source, { flag: "r" }).pipe(
          Effect.flatMap((file) =>
            file.stat.pipe(
              Effect.flatMap((info) =>
                info.type === "File" && info.size <= BigInt(MAX_BYTES)
                  ? file.readAlloc(Number(info.size))
                  : Effect.succeedNone,
              ),
            ),
          ),
          Effect.scoped,
        );
        if (bytes._tag !== "Some" || bytes.value.byteLength > MAX_BYTES) return null;
        const size = readImageDimensions(bytes.value.subarray(0, IMAGE_DIMENSIONS_HEADER_BYTES));
        if (
          size === null ||
          size.width * size.height > TILE_MAX_PIXELS ||
          Math.max(size.width, size.height) <= KIN_ATTACHMENT_TILE_EDGE
        )
          return null;
        const { outcome } = yield* cutBillPage(
          { kind: "photo", preview: "tile", boxes: [], bytes: bytes.value },
          { timeoutMs: 10_000 },
        );
        if (
          outcome._tag !== "cut" ||
          outcome.preview === undefined ||
          outcome.preview.byteLength >= bytes.value.byteLength
        )
          return null;
        const temporary = `${target}.part`;
        yield* fs.writeFile(temporary, outcome.preview).pipe(
          Effect.andThen(
            Effect.uninterruptible(
              Effect.gen(function* () {
                yield* fs.rename(temporary, target);
                // Clearing a chat can remove the original while this copy is being drawn.
                if (!(yield* fs.exists(source))) yield* fs.remove(target, { force: true });
              }),
            ),
          ),
          Effect.ensuring(fs.remove(temporary, { force: true }).pipe(Effect.ignore)),
        );
        return (yield* fs.exists(target)) ? target : null;
      }),
    );
  },
  Effect.orElseSucceed(() => null),
);
