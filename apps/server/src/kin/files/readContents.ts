// @effect-diagnostics nodeBuiltinImport:off -- pin and bound the restore copy before reading bytes.
import * as NodeFS from "node:fs";
import { KinChatError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { readPdfPages } from "../work/statements/statementFiles.ts";

const TEXT_CHARS = 16_000;
const TEXT_BYTES = 1024 * 1024;
const PDF_BYTES = 25 * 1024 * 1024;
const mimeTypes = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "text/tab-separated-values",
  "application/json",
]);

const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });

const load = Effect.fn("KinFiles.loadContents")((path: string, bytes: number) =>
  Effect.tryPromise({
    try: async () => {
      const handle = await NodeFS.promises.open(
        path,
        NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW | NodeFS.constants.O_NONBLOCK,
      );
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size !== bytes) throw new Error("Unexpected restore copy");
        const { buffer, bytesRead } = await handle.read({ buffer: new Uint8Array(bytes) });
        if (bytesRead !== bytes) throw new Error("Incomplete restore copy");
        return buffer;
      } finally {
        await handle.close();
      }
    },
    catch: () =>
      new KinChatError({
        reason: "unavailable",
        message: "Avalon Flow couldn't read the saved file.",
      }),
  }),
);

const readFullBody = Effect.fn("KinFiles.readFullBody")(function* (file: {
  readonly path: string;
  readonly bytes: number;
  readonly mimeType: string | null;
}) {
  const type = file.mimeType?.toLowerCase().split(";", 1)[0]?.trim();
  const pdf = type === "application/pdf";
  if (!pdf && (type === undefined || !mimeTypes.has(type)))
    return yield* invalid("Files can read UTF-8 text or a PDF with a text layer here.");
  if (file.bytes > (pdf ? PDF_BYTES : TEXT_BYTES))
    return yield* invalid("That file is too large to read here.");
  const bytes = yield* load(file.path, file.bytes);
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

export const readContents = Effect.fn("KinFiles.readContents")(function* (
  file: { readonly path: string; readonly bytes: number; readonly mimeType: string | null },
  offset: number,
) {
  const body = yield* readFullBody(file);
  // Offsets count UTF-16 units; do not split a surrogate pair across calls.
  const end = Math.min(body.length, offset + TEXT_CHARS);
  const cut = body.charCodeAt(end - 1);
  const at = end < body.length && cut >= 0xd800 && cut <= 0xdbff ? end - 1 : end;
  return { text: body.slice(offset, at), ...(at < body.length ? { nextOffset: at } : {}) };
});
