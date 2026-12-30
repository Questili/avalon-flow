import { AVALON_ATTACHMENT_TILE_EDGE } from "@t3tools/contracts/avalonChat";
import {
  IMAGE_DIMENSIONS_HEADER_BYTES,
  readImageDimensions,
} from "@t3tools/shared/imageDimensions";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import { cutBillPage } from "../bills/billCutter.ts";
import { TILE_MAX_PIXELS } from "../bills/billCutterProtocol.ts";

const MAX_BYTES = 16 * 1024 * 1024;
const tileWrites = Semaphore.makeUnsafe(1);

export const attachmentTilePath = (path: string) =>
  `${path}.tile-${AVALON_ATTACHMENT_TILE_EDGE}-v1.webp`;
export const attachmentTileRefusalPath = (path: string) => `${attachmentTilePath(path)}.none`;

const originalVersion = ({ size, mtime }: FileSystem.File.Info) =>
  `${size}:${Option.getOrNull(Option.map(mtime, (time) => time.getTime()))}`;

const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const eligibleHeader = (header: Uint8Array) => {
  const jpeg = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
  if (!jpeg && !pngSignature.every((byte, index) => header[index] === byte)) return false;
  const size = readImageDimensions(header);
  return (
    size !== null &&
    size.width * size.height <= TILE_MAX_PIXELS &&
    Math.max(size.width, size.height) > AVALON_ATTACHMENT_TILE_EDGE
  );
};

export const attachmentTile = Effect.fn("AvalonAttachment.tile")(
  function* (source: string) {
    if (!/\.(?:jpe?g|png)$/i.test(source)) return null;
    const fs = yield* FileSystem.FileSystem;
    const target = attachmentTilePath(source);
    if (yield* fs.exists(target)) return target;
    const marker = attachmentTileRefusalPath(source);
    const knownRefusal = (version: string) =>
      fs.readFileString(marker).pipe(
        Effect.map((marked) => marked === version),
        Effect.orElseSucceed(() => false),
      );
    if (yield* knownRefusal(originalVersion(yield* fs.stat(source)))) return null;

    return yield* tileWrites.withPermit(
      Effect.gen(function* () {
        if (yield* fs.exists(target)) return target;
        const checked = yield* Effect.gen(function* () {
          const file = yield* fs.open(source, { flag: "r" });
          const info = yield* file.stat;
          const version = originalVersion(info);
          if (info.type !== "File" || (yield* knownRefusal(version))) return null;
          if (info.size === 0n || info.size > BigInt(MAX_BYTES)) return { version, bytes: null };

          const length = Number(info.size);
          const header = yield* file.readAlloc(Math.min(length, IMAGE_DIMENSIONS_HEADER_BYTES));
          if (Option.isNone(header) || !eligibleHeader(header.value))
            return { version, bytes: null };
          if (header.value.byteLength === length) return { version, bytes: header.value };
          const bytes = yield* file.readAlloc(length, { position: 0n });
          return { version, bytes: Option.getOrNull(bytes) };
        }).pipe(Effect.scoped);
        if (checked === null) return null;

        const { version, bytes } = checked;
        const save = (path: string, data: Uint8Array) => {
          const temporary = `${path}.part`;
          return fs.writeFile(temporary, data).pipe(
            Effect.andThen(
              Effect.uninterruptible(
                Effect.gen(function* () {
                  yield* fs.rename(temporary, path);
                  // Clearing a chat can remove or replace the original during generation.
                  const current = yield* fs.stat(source).pipe(Effect.option);
                  if (Option.isNone(current) || originalVersion(current.value) !== version) {
                    yield* fs.remove(path, { force: true });
                    return false;
                  }
                  return true;
                }),
              ),
            ),
            Effect.ensuring(fs.remove(temporary, { force: true }).pipe(Effect.ignore)),
          );
        };
        if (bytes !== null) {
          const { outcome } = yield* cutBillPage(
            { kind: "photo", preview: "tile", boxes: [], bytes },
            { timeoutMs: 10_000 },
          );
          if (
            outcome._tag === "cut" &&
            outcome.preview !== undefined &&
            outcome.preview.byteLength < bytes.byteLength
          ) {
            return (yield* save(target, outcome.preview)) ? target : null;
          }
        }
        yield* save(marker, new TextEncoder().encode(version));
        return null;
      }),
    );
  },
  Effect.orElseSucceed(() => null),
);
