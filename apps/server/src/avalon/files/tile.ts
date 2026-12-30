import { AVALON_ATTACHMENT_TILE_EDGE } from "@t3tools/contracts/avalonChat";
import { readImageDimensions } from "@t3tools/shared/imageDimensions";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { cutBillPage } from "../bills/billCutter.ts";
import { TILE_MAX_PIXELS } from "../bills/billCutterProtocol.ts";
import { openStored, type Stored } from "./stored.ts";

/** A larger original is never opened for a tile, and a small enough picture is its own. */
const SOURCE_MAX_BYTES = 16 * 1024 * 1024;
const ORIGINAL_MAX_BYTES = 128 * 1024;
/** Few bytes can still unpack to a huge picture, which a list would draw once a row. */
const ORIGINAL_MAX_EDGE = 2048;
const KEPT_TILES = 256;

/**
 * Tiles by the stored copy they were made from, the least recently read dropped first. Kept in
 * memory only: a file deleted for good leaves no picture of itself on the host's disk.
 */
const kept = new Map<string, Uint8Array | null>();
const making = Semaphore.makeUnsafe(1);

const keep = (key: string, tile: Uint8Array | null) => {
  kept.delete(key);
  kept.set(key, tile);
  const oldest = kept.keys().next();
  if (kept.size > KEPT_TILES && !oldest.done) kept.delete(oldest.value);
  return tile;
};

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const cuttable = (bytes: Uint8Array) =>
  (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
  PNG.every((byte, index) => bytes[index] === byte);

/** A picture small enough for a list row, or null when this file has none. */
export const fileTile = Effect.fn("AvalonFiles.tile")(function* (file: Stored) {
  if ("data" in file || file.bytes === 0 || file.bytes > SOURCE_MAX_BYTES) return null;
  const key = `${file.path}\u0000${file.bytes}`;
  const make = Effect.gen(function* () {
    const known = kept.get(key);
    if (known !== undefined) return keep(key, known);
    const stream = yield* openStored(file);
    if (stream === undefined) return null;
    const bytes = new Uint8Array(file.bytes);
    let at = 0;
    yield* Stream.runForEach(stream, (chunk) =>
      Effect.sync(() => {
        bytes.set(chunk, at);
        at += chunk.byteLength;
      }),
    );
    // Read off the bytes themselves, whatever the name says: null for an SVG or anything else.
    const size = readImageDimensions(bytes);
    if (size === null || size.width * size.height > TILE_MAX_PIXELS) return keep(key, null);
    const edge = Math.max(size.width, size.height);
    if (file.bytes <= ORIGINAL_MAX_BYTES && edge <= ORIGINAL_MAX_EDGE) return keep(key, bytes);
    if (edge <= AVALON_ATTACHMENT_TILE_EDGE || !cuttable(bytes)) return keep(key, null);
    const { outcome } = yield* cutBillPage(
      { kind: "photo", preview: "tile", boxes: [], bytes },
      { timeoutMs: 10_000 },
    );
    return keep(key, outcome._tag === "cut" ? (outcome.preview ?? null) : null);
  }).pipe(Effect.scoped);
  const ready = kept.get(key);
  return ready === undefined ? yield* making.withPermit(make) : keep(key, ready);
});
