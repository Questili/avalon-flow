import { AvalonChatError } from "@t3tools/contracts";
import { officePreviewKind, type OfficePreviewKind } from "@t3tools/shared/filePreview";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as DocumentText from "../../provider/DocumentText.ts";
import { readContained } from "../containedFile.ts";
import { readPdfPages } from "../work/statements/statementFiles.ts";
import { otherDocumentText } from "./otherDocuments.ts";
import type { Stored } from "./stored.ts";

const TEXT_CHARS = 16_000;
const TEXT_BYTES = 1024 * 1024;
const OFFICE_BYTES = 16 * 1024 * 1024;
const PDF_BYTES = 25 * 1024 * 1024;
const mimeTypes = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "text/tab-separated-values",
  "application/json",
]);

const isOffice = (kind: OfficePreviewKind | null): kind is "docx" | "xlsx" | "pptx" =>
  kind === "docx" || kind === "xlsx" || kind === "pptx";
/** The most bytes Files reads of a PDF, an Office file, or any other text-bearing file. */
export const readByteCap = (kind: OfficePreviewKind | null, pdf: boolean) =>
  pdf ? PDF_BYTES : isOffice(kind) ? OFFICE_BYTES : TEXT_BYTES;

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const unreadable = invalid("Avalon Flow couldn't read text in that document.");

/** Stored bytes, read only inside their own store; a legacy copy may share its bytes as a hard link. */
export const load = Effect.fn("AvalonFiles.loadContents")(function* (file: CopyRef) {
  const read =
    "data" in file
      ? { _tag: "ok" as const, bytes: file.data }
      : yield* readContained(file.path, {
          allowedRoots: [{ kind: "server", path: file.root }],
          maxBytes: file.bytes,
          singleLink: false,
        });
  if (read._tag !== "ok" || read.bytes.byteLength !== file.bytes)
    return yield* new AvalonChatError({
      reason: "unavailable",
      message: "Avalon Flow couldn't read the saved file.",
    });
  return read.bytes;
});

type CopyRef = Stored & { readonly mimeType: string | null };

const readFullBody = Effect.fn("AvalonFiles.readFullBody")(function* (file: CopyRef) {
  const type = file.mimeType?.toLowerCase().split(";", 1)[0]?.trim();
  const pdf = type === "application/pdf";
  if (!pdf && (type === undefined || !mimeTypes.has(type)))
    return yield* invalid(
      "Choose text, a PDF with text, an Office or OpenDocument file, RTF, EPUB or a notebook.",
    );
  if (file.bytes > (pdf ? PDF_BYTES : TEXT_BYTES))
    return yield* invalid("That file is too large to read here.");
  const bytes = yield* load(file);
  return pdf
    ? yield* Effect.tryPromise({
        try: async () => {
          const pages = await readPdfPages(bytes);
          if (!Array.isArray(pages) || !pages.some((page) => page.trim() !== ""))
            throw new Error("No PDF text");
          return pages.map((page, i) => `--- Page ${i + 1} ---\n${page}`).join("\n\n");
        },
        catch: () => invalid("Avalon Flow couldn't read a text layer in that PDF."),
      })
    : yield* Effect.try({
        try: () => new TextDecoder("utf-8", { fatal: true }).decode(bytes),
        catch: () => invalid("That file isn't UTF-8 text."),
      });
});

export const isReadableFileMime = (mimeType: string | null) => {
  const type = mimeType?.toLowerCase().split(";", 1)[0]?.trim();
  return type === "application/pdf" || (type !== undefined && mimeTypes.has(type));
};

export const readAllText = readFullBody;

// The blob has no extension. Give the attachment worker a private copy of just the
// verified bytes, with a fixed name, and discard its sidecar along with the copy.
export const makeDocumentReader = Effect.gen(function* () {
  const services = yield* Effect.all({
    documents: Effect.serviceOption(DocumentText.DocumentText),
    fs: Effect.serviceOption(FileSystem.FileSystem),
    path: Effect.serviceOption(Path.Path),
  }).pipe(Effect.map(Option.all));
  return Effect.fn("AvalonFiles.documentText")(
    function* (kind: OfficePreviewKind, bytes: Uint8Array) {
      if (!isOffice(kind)) {
        const read = yield* Effect.tryPromise({
          try: () => otherDocumentText(kind, bytes),
          catch: () => unreadable,
        });
        return read.trim() ? read : yield* unreadable;
      }
      if (Option.isNone(services)) return yield* invalid("Document reading isn't available here.");
      const { documents, fs, path } = services.value;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-files-read-" });
      const name = path.join(dir, `file.${kind}`);
      yield* fs.writeFile(name, bytes);
      const extracted = yield* documents.ensure(name);
      const text = extracted === undefined ? "" : yield* fs.readFileString(extracted);
      if (!text.trim()) return yield* unreadable;
      return text;
    },
    Effect.scoped,
    Effect.catchTags({
      PlatformError: () => Effect.fail(invalid("Avalon Flow couldn't read that document.")),
    }),
  );
});

type Named = { readonly name: string; readonly mimeType: string | null };
/** Which document reader a file needs, or null for plain text and PDF. */
export const previewKindOf = ({ name, mimeType }: Named) =>
  officePreviewKind({ name, ...(mimeType === null ? {} : { mimeType }) });
/** Whether `readWhole` has a way to read words out of this kind of file. */
export const isSearchableFile = (file: Named) =>
  previewKindOf(file) !== null || isReadableFileMime(file.mimeType);

/** All the text of a file, however it is stored. */
export const readWhole = Effect.fn("AvalonFiles.readWhole")(function* (
  file: CopyRef & Named,
  extract: Effect.Success<typeof makeDocumentReader>,
) {
  const kind = previewKindOf(file);
  if (isOffice(kind)) {
    if (file.bytes > OFFICE_BYTES)
      return yield* invalid("Choose an Office file of 16 MiB or less.");
  } else if (kind !== null && file.bytes > TEXT_BYTES)
    return yield* invalid("That file is too large to read here.");
  // A renamed text file can have an Office extension but still hold plain UTF-8.
  return kind === null
    ? yield* readFullBody(file)
    : yield* extract(kind, yield* load(file)).pipe(
        Effect.catchTags({
          AvalonChatError: (error) =>
            isReadableFileMime(file.mimeType) ? readFullBody(file) : Effect.fail(error),
        }),
      );
});

export const readContents = Effect.fn("AvalonFiles.readContents")(function* (
  file: CopyRef & Named,
  offset: number,
  extract: Effect.Success<typeof makeDocumentReader>,
) {
  const body = yield* readWhole(file, extract);
  // Offsets count UTF-16 units; do not split a surrogate pair across calls.
  const end = Math.min(body.length, offset + TEXT_CHARS);
  const cut = body.charCodeAt(end - 1);
  const at = end < body.length && cut >= 0xd800 && cut <= 0xdbff ? end - 1 : end;
  return { text: body.slice(offset, at), ...(at < body.length ? { nextOffset: at } : {}) };
});
