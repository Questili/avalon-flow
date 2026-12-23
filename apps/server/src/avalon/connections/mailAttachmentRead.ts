import {
  isProviderSendTurnSupportedImageMimeType,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "@t3tools/contracts";
import { officePreviewKind } from "@t3tools/shared/filePreview";
import * as Effect from "effect/Effect";

import { makeDocumentReader, readByteCap } from "../files/readContents.ts";
import { PDF_PAGE_IMAGES, type PageBudget, renderPdfPages } from "../lead/turn/pdfPageImages.ts";
import { cutText } from "../text.ts";
import { cutBillPage } from "../bills/billCutter.ts";
import { readPdfPages } from "../work/statements/statementFiles.ts";
import type { MailAttachment, MailFile } from "./MailProvider.ts";
import { guardMailText, looksLikeSignInMail, WITHHELD } from "./mailSecretGuard.ts";
import { failure } from "./MailTools.ts";

/** One read's text, then where to read on: enough for a long contract in a few calls. */
const TEXT_CHARS = 40_000;
/** A scanned PDF's pages drawn in one read; a turn draws no more than a chat upload's. */
const PAGES_PER_READ = 10;
const PLAIN = /\.(?:csv|tsv|txt|md|json|log)$/i;
const MB = 1024 * 1024;

export type AttachmentPicture = { readonly mimeType: "image/jpeg"; readonly data: string };
/** Pictures drawn from mail attachments in one turn, spent across its reads. */
export const attachmentPageBudget = (): PageBudget => ({
  pages: PDF_PAGE_IMAGES.pagesPerTurn,
  bytes: PDF_PAGE_IMAGES.bytesPerTurn,
});

const jpeg = (bytes: Uint8Array): AttachmentPicture => ({
  mimeType: "image/jpeg",
  data: Buffer.from(bytes).toString("base64"),
});
const refused = (message: string) => Effect.fail(failure("protocol", message));
const PICTURE_WITHHELD =
  "[picture withheld: it came with a mail that looks like a sign-in or security message, and could show a code or link. Ask the person what it shows.]";
const NO_MORE_PICTURES = `This turn has already drawn ${PDF_PAGE_IMAGES.pagesPerTurn} pages or ${PDF_PAGE_IMAGES.bytesPerTurn / MB} MB of attachment pictures, the most one turn takes. Answer from what you have read, and say which attachment is left to read.`;

const kindOf = (file: Pick<MailFile, "name" | "type">) => {
  const type = file.type.toLowerCase();
  if (type === "message/rfc822" || /\.eml$/i.test(file.name)) return { _tag: "mail" } as const;
  if (type === "application/pdf") return { _tag: "pdf", cap: readByteCap(null, true) } as const;
  if (type.startsWith("image/"))
    return { _tag: "picture", cap: PROVIDER_SEND_TURN_MAX_IMAGE_BYTES } as const;
  const office = officePreviewKind({ name: file.name, mimeType: type });
  if (office !== null)
    return { _tag: "document", office, cap: readByteCap(office, false) } as const;
  if (type.startsWith("text/") || type === "application/json" || PLAIN.test(file.name))
    return { _tag: "text", cap: readByteCap(null, false) } as const;
  return { _tag: "other" } as const;
};

// Refusals name a file only by kind: its name is the sender's words, outside any quote.
const KIND_WORDS = { pdf: "PDF", picture: "picture", document: "document", text: "text file" };

/**
 * Whether a mail attachment can be read here, from what its mail lists: as Files caps an
 * upload of its kind. Checked before its bytes are fetched, and again on the bytes.
 */
export const admitMailAttachment = (file: MailFile) => {
  const kind = kindOf(file);
  if (kind._tag === "mail")
    return failure(
      "protocol",
      "That attachment is a mail saved as a file, which Avalon Flow can't open here. Open it in the mail app, or ask the sender to forward that mail itself.",
    );
  if (kind._tag === "other")
    return failure(
      "protocol",
      "Avalon Flow can't read that kind of attachment: it reads PDFs, pictures, Office, OpenDocument and text files. Save it to Files with mail_save_attachment, or open it from the mail.",
    );
  if (kind._tag === "picture" && !isProviderSendTurnSupportedImageMimeType(file.type.toLowerCase()))
    return failure(
      "protocol",
      "That attachment is a picture of a type Avalon Flow can't show. Ask for it as a JPEG, PNG or PDF.",
    );
  if (file.bytes !== null && file.bytes > kind.cap)
    return failure(
      "protocol",
      `That ${KIND_WORDS[kind._tag]} attachment is over ${Math.round(kind.cap / MB)} MB, the most Avalon Flow reads of one. Ask the sender for a smaller copy, or for the figures in the mail.`,
    );
  return undefined;
};

/**
 * A mail attachment read the way a file uploaded in chat is: a PDF's text, or its pages drawn
 * when it is scanned; a photo as a picture; an Office, OpenDocument or text file as its text;
 * a forwarded mail as its text and its own files. What can't be read says why and what to do.
 * Sign-in mail is withheld as a mail body is, and so is anything that came with one.
 */
export const makeMailAttachmentReader = Effect.gen(function* () {
  const documentText = yield* makeDocumentReader;
  return Effect.fn("AvalonMail.readAttachment")(function* (
    file: MailAttachment,
    offset: number,
    turn: PageBudget,
  ) {
    const signIn = file.within.some((mail) => looksLikeSignInMail(mail.subject, mail.text));
    // The same guard mail_read_thread puts on a mail body: codes and reset links hidden.
    const cut = (subject: string, whole: string) => {
      const guarded = guardMailText(subject, whole);
      if (signIn || guarded.withheld) return WITHHELD;
      const rest = guarded.text.slice(offset);
      return cutText(rest, TEXT_CHARS, {
        boundary: "codeUnit",
        mark: (omitted) =>
          `\n[cut: ${omitted} more characters; read on with this attachmentId and offset ${offset + rest.length - omitted}]`,
      });
    };
    if (file.mail !== undefined)
      return { text: cut(file.mail.subject, file.mail.text), pictures: [] };
    const problem = admitMailAttachment({
      name: file.name,
      type: file.mimeType,
      bytes: file.bytes.byteLength,
    });
    if (problem !== undefined) return yield* problem;
    const kind = kindOf({ name: file.name, type: file.mimeType });
    const pictures = (images: ReadonlyArray<Uint8Array>) => {
      turn.pages -= images.length;
      turn.bytes -= images.reduce((sum, one) => sum + one.byteLength, 0);
      return images.map(jpeg);
    };
    if (kind._tag === "pdf") {
      const read = yield* Effect.promise(() =>
        readPdfPages(file.bytes).catch(() => ({ _tag: "unreadable" as const, reason: "" })),
      );
      if (Array.isArray(read))
        return {
          text: cut("", read.map((page, i) => `--- Page ${i + 1} ---\n${page}`).join("\n\n")),
          pictures: [],
        };
      const failed = read as Exclude<typeof read, ReadonlyArray<string>>;
      if (failed._tag === "needs_password")
        return yield* refused(
          "That PDF attachment is password-protected, so Avalon Flow can't open it. Ask the sender for a copy without a password, or have the person type the figures here.",
        );
      if (failed._tag === "scanned") {
        if (signIn) return { text: PICTURE_WITHHELD, pictures: [] };
        if (turn.pages <= 0 || turn.bytes <= 0) return yield* refused(NO_MORE_PICTURES);
        const drawn = yield* Effect.promise(() =>
          renderPdfPages(file.bytes, {
            pages: Math.min(PAGES_PER_READ, turn.pages),
            bytes: turn.bytes,
          }).catch(() => undefined),
        );
        if (drawn === undefined || drawn.images.length === 0)
          return yield* refused(
            "That PDF attachment is scanned pages with no text, and Avalon Flow couldn't draw them here. Ask the person for photos of the pages in this chat.",
          );
        const shown = drawn.images.length;
        return {
          text: `[No text layer: ${shown === 1 ? "page 1 is attached as a picture" : `pages 1 to ${shown} are attached as pictures`}${shown < drawn.pageCount ? `; ${drawn.pageCount - shown} more pages weren't drawn` : ""}. Read the figures from ${shown === 1 ? "it" : "them"}.]`,
          pictures: pictures(drawn.images),
        };
      }
      return yield* refused(
        `Avalon Flow couldn't open that PDF attachment${"reason" in failed && failed.reason ? ` (${failed.reason})` : ""}. Ask the sender for the file again.`,
      );
    }
    if (kind._tag === "picture") {
      if (signIn) return { text: PICTURE_WITHHELD, pictures: [] };
      if (turn.pages <= 0 || turn.bytes <= 0) return yield* refused(NO_MORE_PICTURES);
      const { outcome } = yield* cutBillPage({
        kind: "photo",
        bytes: file.bytes,
        boxes: [],
        preview: "chat",
      }).pipe(Effect.orElseSucceed(() => ({ outcome: { _tag: "failed" as const } })));
      if (outcome._tag !== "cut" || outcome.preview === undefined)
        return yield* refused(
          "Avalon Flow couldn't open that picture attachment. Ask for it again, or as a PDF.",
        );
      if (outcome.preview.byteLength > turn.bytes) return yield* refused(NO_MORE_PICTURES);
      return { text: "[The picture is attached.]", pictures: pictures([outcome.preview]) };
    }
    if (kind._tag === "document")
      return {
        text: cut(
          "",
          yield* documentText(kind.office, file.bytes).pipe(
            Effect.mapError((error) => failure("protocol", error.message)),
          ),
        ),
        pictures: [],
      };
    const text = yield* Effect.try({
      try: () => new TextDecoder("utf-8", { fatal: true }).decode(file.bytes),
      catch: () => failure("protocol", "That text attachment isn't text Avalon Flow can read."),
    });
    return { text: cut("", text), pictures: [] };
  });
});
