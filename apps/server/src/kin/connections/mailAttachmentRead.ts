import { isProviderSendTurnSupportedImageMimeType } from "@t3tools/contracts";
import { officePreviewKind } from "@t3tools/shared/filePreview";
import * as Effect from "effect/Effect";

import { makeDocumentReader } from "../files/readContents.ts";
import { renderPdfPages } from "../lead/turn/pdfPageImages.ts";
import { cutText } from "../text.ts";
import { cutBillPage } from "../work/billCutter.ts";
import { readPdfPages } from "../work/statements/statementFiles.ts";
import type { MailAttachment } from "./MailProvider.ts";
import { failure } from "./MailTools.ts";

/** One read's text, then where to read on: enough for a long contract in a few calls. */
const TEXT_CHARS = 40_000;
/** A scanned PDF's first pages as pictures in one read, as a chat upload's are drawn. */
const PAGES = { pages: 10, bytes: 8 * 1024 * 1024 };
const PLAIN = /\.(?:csv|tsv|txt|md|json|log)$/i;

export type AttachmentPicture = { readonly mimeType: "image/jpeg"; readonly data: string };

const jpeg = (bytes: Uint8Array): AttachmentPicture => ({
  mimeType: "image/jpeg",
  data: Buffer.from(bytes).toString("base64"),
});
const refused = (message: string) => Effect.fail(failure("protocol", message));

/**
 * A mail attachment read the way a file uploaded in chat is: a PDF's text, or its pages drawn
 * when it is scanned; a photo as a picture; an Office, OpenDocument or text file as its text;
 * a forwarded mail as its text and its own files. What can't be read says why and what to do.
 */
export const makeMailAttachmentReader = Effect.gen(function* () {
  const documentText = yield* makeDocumentReader;
  return Effect.fn("KinMail.readAttachment")(function* (file: MailAttachment, offset: number) {
    const name = file.name;
    const cut = (text: string) => {
      const rest = text.slice(offset);
      return cutText(rest, TEXT_CHARS, {
        boundary: "codeUnit",
        mark: (omitted) =>
          `\n[cut: ${omitted} more characters; read on with this attachmentId and offset ${offset + rest.length - omitted}]`,
      });
    };
    if (file.mail !== undefined) return { text: cut(file.mail.text), pictures: [] };
    const type = file.mimeType.toLowerCase();
    if (type === "application/pdf") {
      const read = yield* Effect.promise(() =>
        readPdfPages(file.bytes).catch(() => ({ _tag: "unreadable" as const, reason: "" })),
      );
      if (Array.isArray(read))
        return {
          text: cut(read.map((page, i) => `--- Page ${i + 1} ---\n${page}`).join("\n\n")),
          pictures: [],
        };
      const failed = read as Exclude<typeof read, ReadonlyArray<string>>;
      if (failed._tag === "needs_password")
        return yield* refused(
          `'${name}' is password-protected, so Avalon Flow can't open it. Ask the sender for a copy without a password, or have the person type the figures here.`,
        );
      if (failed._tag === "scanned") {
        const drawn = yield* Effect.promise(() =>
          renderPdfPages(file.bytes, { ...PAGES }).catch(() => undefined),
        );
        if (drawn === undefined || drawn.images.length === 0)
          return yield* refused(
            `'${name}' is scanned pages with no text, and Avalon Flow couldn't draw them here. Ask the person for photos of the pages in this chat.`,
          );
        const shown = drawn.images.length;
        return {
          text: `[No text layer: ${shown === 1 ? "page 1 is attached as a picture" : `pages 1 to ${shown} are attached as pictures`}${shown < drawn.pageCount ? `; ${drawn.pageCount - shown} more pages weren't drawn` : ""}. Read the figures from ${shown === 1 ? "it" : "them"}.]`,
          pictures: drawn.images.map(jpeg),
        };
      }
      return yield* refused(
        `Avalon Flow couldn't open '${name}': it isn't a PDF it can read${"reason" in failed && failed.reason ? ` (${failed.reason})` : ""}. Ask the sender for the file again.`,
      );
    }
    if (type.startsWith("image/")) {
      if (!isProviderSendTurnSupportedImageMimeType(type))
        return yield* refused(
          `'${name}' is a picture Avalon Flow can't show (${type}). Ask for it as a JPEG, PNG or PDF.`,
        );
      const { outcome } = yield* cutBillPage({
        kind: "photo",
        bytes: file.bytes,
        boxes: [],
        preview: "chat",
      }).pipe(Effect.orElseSucceed(() => ({ outcome: { _tag: "failed" as const } })));
      if (outcome._tag !== "cut" || outcome.preview === undefined)
        return yield* refused(
          `Avalon Flow couldn't open the picture '${name}'. Ask for it again, or as a PDF.`,
        );
      return { text: "[The picture is attached.]", pictures: [jpeg(outcome.preview)] };
    }
    const kind = officePreviewKind({ name, mimeType: type });
    if (kind !== null)
      return {
        text: cut(
          yield* documentText(kind, file.bytes).pipe(
            Effect.mapError((error) => failure("protocol", `'${name}': ${error.message}`)),
          ),
        ),
        pictures: [],
      };
    if (type.startsWith("text/") || type === "application/json" || PLAIN.test(name)) {
      const text = yield* Effect.try({
        try: () => new TextDecoder("utf-8", { fatal: true }).decode(file.bytes),
        catch: () => failure("protocol", `'${name}' isn't text Avalon Flow can read.`),
      });
      return { text: cut(text), pictures: [] };
    }
    return yield* refused(
      `Avalon Flow can't read a file like '${name}' (${type}): it reads PDFs, pictures, Office, OpenDocument and text files. Save it to Files with mail_save_attachment, or open it from the mail.`,
    );
  });
});
