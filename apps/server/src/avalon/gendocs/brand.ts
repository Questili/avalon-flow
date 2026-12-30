import { sha256Hex } from "../shortHash.ts";
import { imageMimeTypeFromBytes } from "@t3tools/shared/image";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- a pure, synchronous content hash; Digest would add a service to every caller.
import * as NodeCrypto from "node:crypto";
import * as NodeZlib from "node:zlib";
import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AVALON_LOGO_MAX_BYTES, type AvalonCompanyLogo } from "@t3tools/contracts/avalonFinance";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as SqlClient from "effect/sql/SqlClient";

import { sentFileSource } from "../chat/sharing.ts";
import {
  createDeterministicAttachmentId,
  resolveAttachmentPathById,
} from "../../attachmentStore.ts";
import { ServerConfig } from "../../config.ts";
import { svgProblem } from "./svgCheck.ts";

/**
 * Files the owner sent in a chat, taken for documents: the company logo, and references a recipe
 * writer may look at. Each is read only from the chat the turn answers in, typed by its bytes,
 * and capped; the logo is copied to a file the org owns, so clearing the chat keeps it.
 */

/** Where the logo is in a render's root, as a template reads it. */
export const logoPath = (extension: string) => `/brand/logo.${extension}`;
const LOGO_CAPS = { bytes: AVALON_LOGO_MAX_BYTES, side: 12_000 } as const;
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

type Sniffed = { readonly mimeType: AvalonCompanyLogo["mimeType"]; readonly extension: string };
/** What the bytes are, of the logo types; a declared type is the sender's word, not this. */
export const sniffImage = (bytes: Uint8Array): Sniffed | undefined => {
  const mimeType = imageMimeTypeFromBytes(bytes);
  if (mimeType === "image/png") return { mimeType, extension: "png" };
  if (mimeType === "image/jpeg") return { mimeType, extension: "jpg" };
  const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 4096));
  return /^(?:﻿)?\s*(?:<\?xml[^>]*>\s*)?(?:<!--(?:(?!-->)[\s\S])*-->\s*)*<svg[\s>]/i.test(head)
    ? { mimeType: "image/svg+xml", extension: "svg" }
    : undefined;
};

const u32 = (bytes: Uint8Array, at: number) =>
  ((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0;
const u16 = (bytes: Uint8Array, at: number) => (bytes[at]! << 8) | bytes[at + 1]!;

/** A JPEG's size from its first frame header; `undefined` when it has none. */
const jpegSize = (bytes: Uint8Array) => {
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return undefined;
    const marker = bytes[at + 1]!;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    const length = u16(bytes, at + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return { height: u16(bytes, at + 5), width: u16(bytes, at + 7) };
    if (length < 2) return undefined;
    at += 2 + length;
  }
  return undefined;
};

/** An SVG's own size in pixels, from its root's plain width and height; else none. */
const svgSize = (text: string) => {
  const root = /<svg\b([^>]*)>/i.exec(text)?.[1] ?? "";
  const length = (name: string) => {
    const value = new RegExp(`\\b${name}\\s*=\\s*["']\\s*([0-9.]+)\\s*(?:px)?\\s*["']`).exec(root);
    const parsed = value === null ? Number.NaN : Number.parseFloat(value[1]!);
    return Number.isFinite(parsed) ? Math.round(parsed) : null;
  };
  return { width: length("width"), height: length("height") };
};

/** The logo's type and size, or why it can't be one: a print-quality logo passes. */
const checkLogo = (
  bytes: Uint8Array,
):
  | { readonly sniffed: Sniffed; readonly width: number | null; readonly height: number | null }
  | { readonly error: string } => {
  if (bytes.length === 0) return { error: "the file is empty" };
  if (bytes.length > LOGO_CAPS.bytes)
    return { error: `it is over ${LOGO_CAPS.bytes / 1048576} MB; send a smaller export` };
  const sniffed = sniffImage(bytes);
  if (sniffed === undefined) return { error: "it isn't a PNG, JPEG or SVG" };
  const size =
    sniffed.mimeType === "image/png"
      ? bytes.length >= 24 && u32(bytes, 12) === 0x49484452
        ? { width: u32(bytes, 16), height: u32(bytes, 20) }
        : undefined
      : sniffed.mimeType === "image/jpeg"
        ? jpegSize(bytes)
        : undefined;
  if (sniffed.mimeType === "image/svg+xml") {
    const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    const problem = svgProblem(text);
    if (problem !== undefined) return { error: `it is an SVG with ${problem}` };
    return { sniffed, ...svgSize(text) };
  }
  if (size === undefined || size.width === 0 || size.height === 0)
    return { error: "Avalon Flow couldn't read its size, so it may be damaged" };
  if (size.width > LOGO_CAPS.side || size.height > LOGO_CAPS.side)
    return {
      error: `it is ${size.width} × ${size.height} pixels; a logo is at most ${LOGO_CAPS.side} on a side`,
    };
  return { sniffed, ...size };
};

const CUT = "it is cut short or damaged; send the file again";
const PNG_CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;

/** How many bytes `data` inflates to, counted as it goes and never past `cap`; none if it can't. */
const inflatedLength = (data: Uint8Array, cap: number) =>
  Effect.promise(
    () =>
      new Promise<number | undefined>((resolve) => {
        const inflate = NodeZlib.createInflate();
        let total = 0;
        inflate.on("data", (chunk: Uint8Array) => {
          total += chunk.length;
          if (total > cap) {
            inflate.destroy();
            resolve(total);
          }
        });
        inflate.on("end", () => resolve(total));
        inflate.on("error", () => resolve(undefined));
        inflate.end(data);
      }),
  );

/** Why a PNG's chunks or image data don't hold together, or `undefined`. */
const pngProblem = Effect.fn("AvalonBrand.pngProblem")(function* (bytes: Uint8Array) {
  let at = 8;
  let header:
    | { width: number; height: number; depth: number; color: number; laced: boolean }
    | undefined;
  const data: Array<Uint8Array> = [];
  let ended = false;
  while (!ended && at + 12 <= bytes.length) {
    const length = u32(bytes, at);
    const end = at + 12 + length;
    if (end > bytes.length) return CUT;
    if (NodeZlib.crc32(bytes.subarray(at + 4, end - 4)) !== u32(bytes, end - 4)) return CUT;
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const body = bytes.subarray(at + 8, end - 4);
    if (type === "IHDR" && length >= 13)
      header = {
        width: u32(body, 0),
        height: u32(body, 4),
        depth: body[8]!,
        color: body[9]!,
        laced: body[12] === 1,
      };
    else if (type === "IDAT") data.push(body);
    else if (type === "IEND") ended = true;
    at = end;
  }
  const channels = header === undefined ? undefined : PNG_CHANNELS[header.color];
  if (!ended || header === undefined || channels === undefined || data.length === 0) return CUT;
  const { width, height } = header;
  const row = (pixels: number) =>
    pixels === 0 ? 0 : 1 + Math.ceil((pixels * channels * header.depth) / 8);
  const expected = header.laced
    ? ADAM7.reduce(
        (sum, [x, y, dx, dy]) =>
          sum + row(Math.ceil((width - x) / dx)) * Math.max(0, Math.ceil((height - y) / dy)),
        0,
      )
    : row(width) * height;
  const total = new Uint8Array(data.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of data) {
    total.set(part, offset);
    offset += part.length;
  }
  const inflated = yield* inflatedLength(total, expected);
  return inflated === undefined || inflated < expected ? CUT : undefined;
});

/** Why a JPEG has no whole image: no frame, no scan, or no end after its scan. */
const jpegProblem = (bytes: Uint8Array) => {
  let at = 2;
  let frame = false;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return CUT;
    const marker = bytes[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    const length = u16(bytes, at + 2);
    if (length < 2 || at + 2 + length > bytes.length) return CUT;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) frame = true;
    if (marker === 0xda) {
      const scan = at + 2 + length;
      // The image ends at its last end marker; a scan with no data, or none, is cut.
      for (let end = bytes.length - 2; end > scan; end -= 1)
        if (bytes[end] === 0xff && bytes[end + 1] === 0xd9) return frame ? undefined : CUT;
      return CUT;
    }
    at += 2 + length;
  }
  return CUT;
};

/** Why the logo's bytes don't hold a whole image, read through: `checkLogo` reads only headers. */
export const decodeProblem = Effect.fn("AvalonBrand.decodeProblem")(function* (
  bytes: Uint8Array,
  mimeType: AvalonCompanyLogo["mimeType"],
) {
  if (mimeType === "image/png") return yield* pngProblem(bytes);
  if (mimeType === "image/jpeg") return jpegProblem(bytes);
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  return /<\/svg\s*>\s*$/i.test(text) ? undefined : CUT;
});

export type ChatFile = {
  readonly attachmentId: string;
  readonly mimeType: string | null;
  readonly name: string | null;
};
type SequencedChatFile = ChatFile & { readonly seq: number };

const plain = (given: string) => given.trim().toLowerCase();
const stem = (given: string) => plain(given).replace(/\.[a-z0-9]{1,10}$/, "");

const chooseFile = (files: ReadonlyArray<SequencedChatFile>, given: string) => {
  const want = plain(given);
  const byId =
    files.find((file) => plain(file.attachmentId) === want) ??
    files.find((file) => stem(file.attachmentId) === stem(given));
  if (byId !== undefined) return { _tag: "found" as const, file: byId };
  const byName = files.filter((file) => file.name !== null && plain(file.name) === want);
  if (byName.length > 0) {
    const tied = byName.filter((file) => file.seq === byName[0]!.seq);
    return tied.length === 1
      ? { _tag: "found" as const, file: tied[0]! }
      : { _tag: "tied" as const, matches: tied };
  }
  const byStem = files.filter((file) => file.name !== null && stem(file.name) === want);
  if (byStem.length === 0) return { _tag: "none" as const };
  if (new Set(byStem.map((file) => plain(file.name!))).size > 1)
    return { _tag: "tied" as const, matches: byStem };
  const tied = byStem.filter((file) => file.seq === byStem[0]!.seq);
  return tied.length === 1
    ? { _tag: "found" as const, file: tied[0]! }
    : { _tag: "tied" as const, matches: tied };
};

/** The named files as they are on live messages of `chatId`, in request order (undefined if absent). */
export const chatFiles = Effect.fn("AvalonBrand.chatFiles")(function* (
  orgId: AvalonOrgId,
  chatId: string | undefined,
  given: ReadonlyArray<string>,
  shared: boolean,
) {
  if (chatId === undefined || given.length === 0) return given.map(() => undefined);
  const sql = yield* SqlClient.SqlClient;
  const files = yield* sql<SequencedChatFile>`SELECT a.attachment_id AS "attachmentId",
      (SELECT json_extract(j.value, '$.mimeType') FROM json_each(COALESCE(avalon_messages.attachments_json, '[]')) j
        WHERE json_extract(j.value, '$.id') = a.attachment_id) AS "mimeType",
      (SELECT json_extract(j.value, '$.name') FROM json_each(COALESCE(avalon_messages.attachments_json, '[]')) j
        WHERE json_extract(j.value, '$.id') = a.attachment_id) AS name,
      MAX(avalon_messages.seq) AS seq
    ${sentFileSource(sql, orgId, chatId, shared)}
    GROUP BY a.attachment_id ORDER BY MAX(avalon_messages.seq) DESC, a.attachment_id`;
  const results: Array<ChatFile | undefined> = [];
  for (const one of given) {
    const picked = chooseFile(files, one);
    if (picked._tag === "tied") {
      const list = picked.matches
        .slice(0, 6)
        .map((file) => `${file.name ?? file.attachmentId} (${file.attachmentId})`)
        .join(", ");
      return yield* invalid(
        `More than one file in this chat matches “${one}”: ${list}. Pass the attachment id you mean (for files_read, pass it as path).`,
      );
    }
    results.push(picked._tag === "found" ? picked.file : undefined);
  }
  return results;
});

/** A stored file's bytes, read only when it is no larger than `cap`. */
export const readStoredFile = Effect.fn("AvalonBrand.readStoredFile")(function* (
  attachmentId: string,
  cap: number,
) {
  const fs = yield* FileSystem.FileSystem;
  const { attachmentsDir } = yield* ServerConfig;
  const path = resolveAttachmentPathById({ attachmentsDir, attachmentId });
  if (path === null) return { error: "the file is no longer stored" } as const;
  const info = yield* fs.stat(path);
  if (info.type !== "File") return { error: "the file is no longer stored" } as const;
  if (Number(info.size) > cap)
    return { error: `it is over ${Math.floor(cap / 1048576)} MB` } as const;
  return { path, bytes: yield* fs.readFile(path) } as const;
});

const NOT_HERE =
  "is not a file in this chat. Use the id of an image the owner sent in the chat you are answering.";

/**
 * The owner's image in this chat, checked and copied to a file the org owns as its logo: the
 * same bytes again are the same file. Nothing is re-encoded.
 */
export const takeLogo = Effect.fn("AvalonBrand.takeLogo")(function* (
  orgId: AvalonOrgId,
  chatId: string | undefined,
  attachmentId: string,
  shared: boolean,
) {
  const [file] = yield* chatFiles(orgId, chatId, [attachmentId], shared);
  if (file === undefined) return yield* invalid(`${attachmentId} ${NOT_HERE} Nothing changed.`);
  return yield* keepLogo(orgId, file);
});

/**
 * A stored file, from a chat or the owner's own upload, checked as a logo and copied to a file
 * the org owns: the same bytes again are the same file. Nothing is re-encoded.
 */
export const keepLogo = Effect.fn("AvalonBrand.keepLogo")(function* (
  orgId: AvalonOrgId,
  file: Pick<ChatFile, "attachmentId" | "name">,
) {
  const read = yield* readStoredFile(file.attachmentId, LOGO_CAPS.bytes);
  if ("error" in read)
    return yield* invalid(`That logo can't be used: ${read.error}. Nothing changed.`);
  const checked = checkLogo(read.bytes);
  if ("error" in checked)
    return yield* invalid(`That logo can't be used: ${checked.error}. Nothing changed.`);
  const broken = yield* decodeProblem(read.bytes, checked.sniffed.mimeType);
  if (broken !== undefined)
    return yield* invalid(`That logo can't be used: ${broken}. Nothing changed.`);
  const sha256 = sha256Hex(read.bytes);
  const base = createDeterministicAttachmentId(STORED_ID.attachment, `${orgId}:logo:${sha256}`);
  const fs = yield* FileSystem.FileSystem;
  const { attachmentsDir } = yield* ServerConfig;
  if (base === null) return yield* invalid("Avalon Flow couldn't keep that logo. Nothing changed.");
  const ownId = `${base}-${checked.sniffed.extension}`;
  const target = `${attachmentsDir}/${ownId}.${checked.sniffed.extension}`;
  if (!(yield* fs.exists(target))) {
    const scratch = `${target}.${NodeCrypto.randomUUID()}.tmp`;
    yield* fs.writeFile(scratch, read.bytes);
    yield* fs.rename(scratch, target);
  }
  const logo: AvalonCompanyLogo = {
    attachmentId: ownId,
    name: (file.name ?? `logo.${checked.sniffed.extension}`).slice(0, 255),
    mimeType: checked.sniffed.mimeType,
    bytes: read.bytes.length,
    width: checked.width,
    height: checked.height,
    sha256,
  };
  return {
    logo,
    bytes: read.bytes,
    extension: checked.sniffed.extension,
    shown: { attachmentId: file.attachmentId, mimeType: checked.sniffed.mimeType },
  };
});

/** Where the logo's file is, checked again against what the profile holds; `null` if gone or changed. */
export const logoFile = Effect.fn("AvalonBrand.logoFile")(function* (logo: AvalonCompanyLogo) {
  const read = yield* readStoredFile(logo.attachmentId, LOGO_CAPS.bytes).pipe(
    Effect.orElseSucceed(() => ({ error: "unreadable" }) as const),
  );
  if ("error" in read) return null;
  const sniffed = sniffImage(read.bytes);
  if (sniffed?.mimeType !== logo.mimeType || sha256Hex(read.bytes) !== logo.sha256) return null;
  return { bytes: read.bytes, extension: sniffed.extension };
});
