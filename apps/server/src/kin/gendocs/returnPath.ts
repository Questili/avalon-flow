import { sha256Hex } from "../shortHash.ts";
import { capText } from "../text.ts";
// @effect-diagnostics nodeBuiltinImport:off -- path helpers beside descriptor-backed reads in containedFile.ts.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { imageMimeTypeFromBytes } from "@t3tools/shared/image";
import * as Effect from "effect/Effect";

import { withArticle } from "../article.ts";
import {
  type AllowedRoot,
  type AnchoredDirectory,
  type ContainedFileRefusalCode,
  isAnchoredDirectoryStillThere,
  openAnchoredDirectory,
  readContainedFile,
  readFromAnchoredDirectory,
} from "../containedFile.ts";
import { hasPdfSignature } from "./fileSignatures.ts";
import { officeProblem } from "./officeCheck.ts";
import { svgProblem } from "./svgCheck.ts";

/**
 * How a made file is checked before Kin keeps it: a regular file with one link, within the caps,
 * whose leading bytes are its named type. Nothing is executed or unpacked to disk: an Office
 * file's directory and links are read in memory.
 */

/**
 * A 60-page deck with a full-screen image per slide is about 60-90 MB as PPTX or PDF; a month's
 * pack is a handful of sheets. Past these, a job is almost surely wrong, and a phone pays for it.
 */
const RETURN_CAPS = {
  files: 20,
  fileBytes: 100 * 1024 * 1024,
  totalBytes: 200 * 1024 * 1024,
} as const;

export type ReturnCaps = {
  readonly files: number;
  readonly fileBytes: number;
  readonly totalBytes: number;
};

const OUT_DIR = "out";

const MIME_TYPES = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
  csv: "text/csv",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  md: "text/markdown",
  txt: "text/plain",
  json: "application/json",
} as const;
type Extension = keyof typeof MIME_TYPES;
const isExtension = (value: string): value is Extension => Object.hasOwn(MIME_TYPES, value);

export type Taken = {
  readonly name: string;
  readonly extension: Extension;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
  readonly sha256: string;
  /** A PDF's page count, when its page objects can be counted without parsing it. */
  readonly pages: number | null;
};
export type Refused = {
  readonly name: string;
  /** What was found, in plain words for the owner and the agent. */
  readonly reason: string;
  /** For the agent only: how to make it so Kin takes it back. */
  readonly retry?: string;
};
export type Returned = {
  readonly taken: ReadonlyArray<Taken>;
  readonly refused: ReadonlyArray<Refused>;
};

const plainName = /^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,99}$/;
// A page reaches chat only as the agent's own kin_visual, under that turn's rules.
const HTML_REFUSAL =
  "an HTML page doesn't come back as a file: make a PDF or a PNG of it, or send the page itself with kin_visual";
const megabytes = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`;

/** `out/<name>` or a bare `<name>`; anything with another directory, `..` or a leading `/` is not. */
const outputName = (ref: string): string | undefined => {
  const trimmed = ref.trim();
  const name = trimmed.startsWith(`${OUT_DIR}/`) ? trimmed.slice(OUT_DIR.length + 1) : trimmed;
  if (!plainName.test(name) || name.includes("..")) return undefined;
  return name;
};

const utf8 = (bytes: Uint8Array): string | undefined => {
  if (bytes.includes(0)) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
};

/** How the agent makes a refused file again so Kin takes it; never shown to the owner. */
const RETRY_HINTS: Partial<Record<Extension, string>> = {
  xlsx: "Avalon Flow takes back Office files with no macros, embedded objects or outside links, plain web and email hyperlinks aside: make it again without them, or return a PDF.",
  docx: "Avalon Flow takes back Office files with no macros, embedded objects or outside links, plain web and email hyperlinks aside: make it again without them, or return a PDF.",
  pptx: "Avalon Flow takes back Office files with no macros, embedded objects or outside links, plain web and email hyperlinks aside: make it again without them, or return a PDF.",
  svg: "Avalon Flow takes back only plain drawings: return it as a PNG or a PDF, or show it in chat with kin_visual.",
};

/** Why these bytes are not the type `extension` says, or `undefined` when they are. */
export const typeMismatch = async (
  extension: Extension,
  bytes: Uint8Array,
): Promise<string | undefined> => {
  const wrong = `its bytes aren't ${withArticle(extension.toUpperCase())} file`;
  switch (extension) {
    case "pdf":
      return hasPdfSignature(bytes) ? undefined : wrong;
    case "png":
    case "jpg":
    case "jpeg":
    case "webp":
      return imageMimeTypeFromBytes(bytes) === MIME_TYPES[extension] ? undefined : wrong;
    case "xlsx":
    case "docx":
    case "pptx": {
      if (![0x50, 0x4b, 0x03, 0x04].every((byte, index) => bytes[index] === byte)) return wrong;
      const problem = await officeProblem(extension, bytes);
      return problem === undefined
        ? undefined
        : `it's ${withArticle(extension.toUpperCase())} that ${problem}`;
    }
    case "svg": {
      const text = utf8(bytes);
      if (text === undefined || !/<svg[\s>/]/.test(text)) return wrong;
      const problem = svgProblem(text);
      return problem === undefined ? undefined : `it's an SVG with ${problem}`;
    }
    case "json": {
      const text = utf8(bytes);
      if (text === undefined) return wrong;
      try {
        JSON.parse(text);
        return undefined;
      } catch {
        return wrong;
      }
    }
    case "csv": {
      const text = utf8(bytes);
      return text === undefined ? "it isn't plain UTF-8 text" : csvProblem(text);
    }
    case "md":
    case "txt":
      return utf8(bytes) === undefined ? "it isn't plain UTF-8 text" : undefined;
  }
};

const PLAIN_NUMBER = /^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/;
const FORMULA_START: Record<string, string> = {
  "=": '"="',
  "+": '"+"',
  "-": '"-"',
  "@": '"@"',
  "\t": "a tab",
  "\r": "a carriage return",
};

/** The first cell a spreadsheet would run as a formula, by row and column, or `undefined`. */
const csvProblem = (text: string): string | undefined => {
  let row = 1;
  let column = 1;
  let at = 0;
  while (at <= text.length) {
    let cell = "";
    if (text[at] === '"') {
      at += 1;
      while (at < text.length) {
        if (text[at] === '"') {
          if (text[at + 1] !== '"') break;
          at += 1;
        }
        cell += text[at];
        at += 1;
      }
      at += 1;
    }
    while (
      at < text.length &&
      text[at] !== "," &&
      text[at] !== "\n" &&
      !text.startsWith("\r\n", at)
    ) {
      cell += text[at];
      at += 1;
    }
    const start = cell.replace(/^ +/, "")[0];
    if (
      start !== undefined &&
      FORMULA_START[start] !== undefined &&
      !PLAIN_NUMBER.test(cell.trim())
    )
      return `row ${row}, column ${column} starts with ${FORMULA_START[start]}: a spreadsheet would run it as a formula. Write that cell with a leading ' (as the starter recipes do) or as a plain number`;
    if (text[at] === ",") {
      column += 1;
      at += 1;
    } else {
      row += 1;
      column = 1;
      at += text[at] === "\r" ? 2 : 1;
    }
  }
  return undefined;
};

const pdfPages = (bytes: Uint8Array) => {
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
  const count = text.match(/\/Type\s*\/Page(?![A-Za-z])/g)?.length ?? 0;
  return count > 0 ? count : null;
};

const refusalReason = (
  code: ContainedFileRefusalCode,
  budget: number,
  outsideReason: string,
): string => {
  switch (code) {
    case "not_found":
      return "it was named but isn't there";
    case "symlink":
      return "it's a link";
    case "hard_link":
      return "it has another link to it (a hard link)";
    case "not_regular_file":
      return "it isn't a regular file";
    case "outside_root":
    case "traversal":
    case "not_absolute":
      return outsideReason;
    case "too_large":
      return `it's over the ${megabytes(budget)} cap`;
    case "changed":
      return "it changed while Avalon Flow read it";
    case "unreadable":
      return "Avalon Flow couldn't read it";
  }
};

type Read = { readonly bytes: Uint8Array } | { readonly refused: string };

/** One named file, through a descriptor opened without following a link, on out/'s own device. */
const readOne = async (
  anchor: Pick<AnchoredDirectory, "base"> & { readonly dev: bigint | undefined },
  name: string,
  budget: number,
): Promise<Read> => {
  const result = await readFromAnchoredDirectory(anchor, name, { maxBytes: budget });
  return result._tag === "ok"
    ? { bytes: result.bytes }
    : { refused: refusalReason(result.code, budget, "it isn't in out/") };
};

const NOT_PLAIN = { refused: "out/ isn't a plain folder" } as const;

/**
 * The worktree's own `out/`, opened once as a directory without following a link. On Linux its
 * children are opened through `/proc/self/fd/<n>/`, so a later swap of the path can't redirect
 * them; elsewhere they go by path, and `isAnchoredDirectoryStillThere` catches a swap that
 * outlasts the read.
 */
const anchorOut = (worktree: string): Promise<AnchoredDirectory | { readonly refused: string }> =>
  (async () => {
    const worktreeDir = await openAnchoredDirectory(worktree);
    if ("_tag" in worktreeDir) {
      return worktreeDir.code === "symlink"
        ? { refused: "the worktree isn't a plain folder" }
        : { refused: "Avalon Flow couldn't read the worktree" };
    }
    try {
      const realWorktree = await NodeFS.promises.realpath(worktree);
      const realInfo = await NodeFS.promises.lstat(realWorktree, { bigint: true });
      if (
        !realInfo.isDirectory() ||
        realInfo.isSymbolicLink() ||
        realInfo.dev !== worktreeDir.dev ||
        realInfo.ino !== worktreeDir.ino
      ) {
        return { refused: "the worktree changed while Avalon Flow read it" };
      }
      const outLogical = NodePath.join(realWorktree, OUT_DIR);
      const outTarget = worktreeDir.anchoredByFd
        ? NodePath.join(worktreeDir.base, OUT_DIR)
        : outLogical;
      const opened = await openAnchoredDirectory(outTarget);
      if ("_tag" in opened)
        return opened.code === "not_found"
          ? { refused: "the worktree has no out/ folder" }
          : NOT_PLAIN;
      if (!worktreeDir.anchoredByFd && !(await isAnchoredDirectoryStillThere(worktreeDir))) {
        await opened.handle.close().catch(() => {});
        return { refused: "the worktree changed while Avalon Flow read it" };
      }
      return { ...opened, path: outLogical };
    } finally {
      await worktreeDir.handle.close().catch(() => {});
    }
  })().catch(() => ({ refused: "Avalon Flow couldn't read the worktree" }));

/**
 * Takes the files the report named, and nothing else. Returns each one taken with its bytes and
 * hash, and each one refused with a reason in plain words for the agent and the owner.
 */
export const takeOutputs = Effect.fn("KinGenDocs.takeOutputs")(function* (input: {
  readonly worktree: string;
  readonly named: ReadonlyArray<string>;
  readonly caps?: ReturnCaps;
}) {
  const caps = input.caps ?? RETURN_CAPS;
  const refused: Array<Refused> = [];
  const taken: Array<Taken> = [];
  const seen = new Set<string>();
  const wanted: Array<{
    readonly ref: string;
    readonly name: string;
    readonly extension: Extension;
  }> = [];
  for (const ref of input.named) {
    const shown = capText(ref.trim(), 120);
    const name = outputName(ref);
    if (name === undefined) {
      refused.push({ name: shown, reason: "it isn't a plain file name in out/" });
      continue;
    }
    if (seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const extension = NodePath.extname(name).slice(1).toLowerCase();
    if (extension === "html" || extension === "htm") {
      refused.push({ name, reason: HTML_REFUSAL });
      continue;
    }
    if (!isExtension(extension)) {
      refused.push({
        name,
        reason: `.${extension || "(none)"} isn't a file type Avalon Flow takes back`,
      });
      continue;
    }
    if (wanted.length >= caps.files) {
      refused.push({ name, reason: `a job returns at most ${caps.files} files` });
      continue;
    }
    wanted.push({ ref, name, extension });
  }
  if (wanted.length === 0) return { taken, refused } satisfies Returned;
  const anchor = yield* Effect.promise(() => anchorOut(input.worktree));
  if ("refused" in anchor) {
    for (const one of wanted) refused.push({ name: one.name, reason: anchor.refused });
    return { taken, refused } satisfies Returned;
  }
  yield* Effect.addFinalizer(() => Effect.promise(() => anchor.handle.close()).pipe(Effect.ignore));
  let total = 0;
  for (const one of wanted) {
    const budget = Math.min(caps.fileBytes, caps.totalBytes - total);
    const read = yield* Effect.promise(() => readOne(anchor, one.name, budget));
    if ("refused" in read) {
      refused.push({
        name: one.name,
        reason:
          budget < caps.fileBytes && read.refused.startsWith("it's over")
            ? `the job's files together are over the ${megabytes(caps.totalBytes)} cap`
            : read.refused,
      });
      continue;
    }
    const mismatch = yield* Effect.promise(() => typeMismatch(one.extension, read.bytes));
    if (mismatch !== undefined) {
      const retry = RETRY_HINTS[one.extension];
      refused.push({ name: one.name, reason: mismatch, ...(retry === undefined ? {} : { retry }) });
      continue;
    }
    total += read.bytes.byteLength;
    taken.push({
      name: one.name,
      extension: one.extension,
      mimeType: MIME_TYPES[one.extension],
      bytes: read.bytes,
      sha256: sha256Hex(read.bytes),
      pages: one.extension === "pdf" ? pdfPages(read.bytes) : null,
    });
  }
  if (!(yield* Effect.promise(() => isAnchoredDirectoryStillThere(anchor)))) {
    for (const one of taken)
      refused.push({ name: one.name, reason: "out/ changed while Avalon Flow read it" });
    return { taken: [], refused } satisfies Returned;
  }
  return { taken, refused } satisfies Returned;
}, Effect.scoped);

export type TakeFileOptions = {
  readonly allowedRoots: ReadonlyArray<AllowedRoot>;
  readonly deniedRoots?: ReadonlyArray<string>;
  readonly fileBytes?: number;
};

/**
 * A file an agent made in its own session, by its path: a regular file, not a link and not behind
 * a linked parent folder, contained in an allowed root, within the cap, with a plain name, whose
 * leading bytes are its named type. `refused` says why in plain words.
 */
export const takeFile = Effect.fn("KinGenDocs.takeFile")(function* (
  file: string,
  options: TakeFileOptions,
) {
  const fileBytes = options.fileBytes ?? RETURN_CAPS.fileBytes;
  const { allowedRoots, deniedRoots } = options;
  const trimmed = file.trim();
  const name = NodePath.basename(trimmed);
  const refuse = (reason: string, retry?: string): Refused => ({
    name: capText(name, 120),
    reason,
    ...(retry === undefined ? {} : { retry }),
  });
  if (!NodePath.isAbsolute(trimmed)) return refuse("give its full path, from /");
  if (!plainName.test(name))
    return refuse(
      "its name isn't plain: letters, digits, spaces, . _ - and brackets",
      "Rename it, then give the new path.",
    );
  const extension = NodePath.extname(name).slice(1).toLowerCase();
  if (extension === "html" || extension === "htm")
    return refuse(
      "an HTML page isn't kept as a file",
      "Make a PDF or a PNG of it, or show the page in chat with kin_visual.",
    );
  if (!isExtension(extension))
    return refuse(`.${extension || "(none)"} isn't a file type Avalon Flow keeps`);
  const read = yield* Effect.promise(() =>
    readContainedFile(trimmed, {
      allowedRoots,
      deniedRoots,
      maxBytes: fileBytes,
    }),
  );
  if (read._tag === "refused") {
    const retry =
      read.code === "outside_root" || read.code === "traversal"
        ? `Save it in an allowed folder: ${allowedRoots.map((root) => root.path).join(", ")}.`
        : undefined;
    return refuse(refusalReason(read.code, fileBytes, "it isn't in an allowed folder"), retry);
  }
  const mismatch = yield* Effect.promise(() => typeMismatch(extension, read.bytes));
  if (mismatch !== undefined) return refuse(mismatch, RETRY_HINTS[extension]);
  return {
    name,
    extension,
    mimeType: MIME_TYPES[extension],
    bytes: read.bytes,
    sha256: sha256Hex(read.bytes),
    pages: extension === "pdf" ? pdfPages(read.bytes) : null,
  } satisfies Taken;
});
