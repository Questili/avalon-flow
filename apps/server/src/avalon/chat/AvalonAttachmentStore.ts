import { AvalonChatError, type AvalonAttachment } from "@t3tools/contracts/avalonChat";
import {
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  isProviderSendTurnSupportedImageMimeType,
} from "@t3tools/contracts/chatAttachment";
import { isSvgAttachment } from "@t3tools/shared/image";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { forgetPendingAttachment, type PendingUploadOwner } from "../../assets/AttachmentUpload.ts";
import { resolveAttachmentRelativePath } from "../../attachmentPaths.ts";
import {
  attachmentFileExtension,
  createAttachmentId,
  parseAttachmentFileExtension,
  resolveAttachmentPathById,
} from "../../attachmentStore.ts";
import * as ServerConfig from "../../config.ts";
import { inferImageExtension } from "../../imageMime.ts";
import * as AttachmentClaims from "../../orchestration-v2/AttachmentClaims.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import { pageImageId } from "../lead/turn/content.ts";
import { PDF_PAGE_IMAGES } from "../lead/turn/pdfPageImages.ts";
import { billPhotoPreviewPath } from "../bills/billPhotoForModel.ts";
import { attachmentTilePath, attachmentTileRefusalPath } from "./attachmentTile.ts";
import { isAvalonAttachmentId, AVALON_ATTACHMENT_ID_PREFIX } from "./attachmentIds.ts";

// Avalon's files sit beside threads' in the attachments directory, under their own id prefix.
const AVALON_ATTACHMENT_OWNER = AVALON_ATTACHMENT_ID_PREFIX.slice(0, -1);
export const AVALON_RECEIPT_FILE_OWNER = `${AVALON_ATTACHMENT_ID_PREFIX}receipt`;
export const AVALON_MAIL_FILE_OWNER = `${AVALON_ATTACHMENT_ID_PREFIX}mail`;

/** The page images a turn drew of a stored PDF (`turn/content.ts`) go with it. */
const pagesOf = (attachmentId: string) =>
  parseAttachmentFileExtension(attachmentId) === "pdf"
    ? Array.from({ length: PDF_PAGE_IMAGES.pagesPerTurn }, (_, index) =>
        pageImageId(attachmentId, index + 1),
      ).filter((id) => id !== null)
    : [];

const refused = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

export interface ClaimedAvalonAttachments {
  readonly attachments: ReadonlyArray<AvalonAttachment>;
  readonly claimed: AttachmentClaims.ClaimedAttachments;
}

/**
 * Moves a person's uploads out of the pending pool and into Avalon's keeping, through the same
 * claim a thread message uses. A message row is written only after its files are claimed.
 */
export class AvalonAttachmentStore extends Context.Service<
  AvalonAttachmentStore,
  {
    /** Only `owner`'s own uploads, each moved so that one upload lands in one message at most. */
    readonly claim: (
      attachments: ReadonlyArray<AvalonAttachment>,
      owner: PendingUploadOwner,
      purpose?: "expenseReceipt",
    ) => Effect.Effect<ClaimedAvalonAttachments, AvalonChatError>;
    /** Puts back the uploads of a message that was never written. */
    readonly release: (claimed: ClaimedAvalonAttachments) => Effect.Effect<void>;
    /** Drops the pending uploads a written message no longer needs. */
    readonly discardPending: (attachments: ReadonlyArray<AvalonAttachment>) => Effect.Effect<void>;
    /** Keeps a page an agent wrote as a new file of Avalon's, never replacing one. */
    readonly storePage: (html: string) => Effect.Effect<string, AvalonChatError>;
    readonly storeFile: (
      bytes: Uint8Array,
      extension: "pdf" | "txt",
    ) => Effect.Effect<string, AvalonChatError>;
    /** Keeps a picture Avalon drew as a new image file of Avalon's, read as any chat image is. */
    readonly storeImage: (
      bytes: Uint8Array,
      extension?: "png" | "jpg" | "webp" | "gif",
    ) => Effect.Effect<string, AvalonChatError>;
    /** Stores a file sent directly by a coding agent, reusing company attachment limits and storage. */
    readonly storeUpload: (input: {
      readonly bytes: Uint8Array;
      readonly name: string;
      readonly mimeType: string;
    }) => Effect.Effect<AvalonAttachment, AvalonChatError>;
    /** New files of the same bytes, for another message: a stored file belongs to one. */
    readonly copy: (
      attachments: ReadonlyArray<AvalonAttachment>,
    ) => Effect.Effect<ReadonlyArray<AvalonAttachment>, AvalonChatError>;
    /** Deletes Avalon's stored files by id, for good; one already gone is not an error. */
    readonly remove: (attachmentIds: ReadonlyArray<string>) => Effect.Effect<void>;
    /** The files on disk `remove` would delete for these ids, with their sizes. */
    readonly stored: (
      attachmentIds: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyArray<{ readonly path: string; readonly bytes: number }>>;
  }
>()("t3/avalon/chat/AvalonAttachmentStore") {}

export const layer = Layer.effect(
  AvalonAttachmentStore,
  Effect.gen(function* () {
    const context = Context.mergeAll(
      Context.make(ServerConfig.ServerConfig, yield* ServerConfig.ServerConfig),
      Context.make(FileSystem.FileSystem, yield* FileSystem.FileSystem),
      Context.make(DocumentText.DocumentText, yield* DocumentText.DocumentText),
    );
    const { attachmentsDir } = Context.get(context, ServerConfig.ServerConfig);
    const fs = Context.get(context, FileSystem.FileSystem);
    const pathsOf = (attachmentIds: ReadonlyArray<string>) =>
      attachmentIds.filter(isAvalonAttachmentId).flatMap((attachmentId) => {
        const originals = [attachmentId, ...pagesOf(attachmentId)]
          .map((id) => resolveAttachmentPathById({ attachmentsDir, attachmentId: id }))
          .filter((path) => path !== null);
        return [
          ...originals,
          ...originals.flatMap((path) => [
            attachmentTilePath(path),
            attachmentTileRefusalPath(path),
          ]),
          ...(["bill", "chat"] as const).flatMap(
            (kind) => billPhotoPreviewPath(attachmentsDir, attachmentId, kind) ?? [],
          ),
        ];
      });
    const save = Effect.fnUntraced(function* (
      content: string | Uint8Array,
      extension: string,
      kind: "page" | "file" | "picture",
    ) {
      // A picture's id has no extension suffix, just as for an uploaded image.
      const suffix = kind === "picture" ? undefined : extension;
      const id = createAttachmentId(AVALON_ATTACHMENT_OWNER, suffix);
      const message = `The ${kind} could not be saved.`;
      if (id === null) return yield* refused(message);
      const filePath = resolveAttachmentRelativePath({
        attachmentsDir,
        relativePath: `${id}.${extension}`,
      });
      if (filePath === null) return yield* refused(message);
      const label = kind === "page" ? "visual" : kind;
      yield* fs.makeDirectory(attachmentsDir, { recursive: true }).pipe(
        Effect.andThen(
          typeof content === "string"
            ? fs.writeFileString(filePath, content, { flag: "wx" })
            : fs.writeFile(filePath, content, { flag: "wx" }),
        ),
        Effect.tapError((cause) =>
          kind === "file"
            ? Effect.void
            : Effect.logWarning(`Avalon could not save a ${label}.`, cause),
        ),
        Effect.mapError(() => refused(message)),
      );
      return id;
    });
    const storeUpload = Effect.fn("AvalonAttachmentStore.storeUpload")(function* (input: {
      readonly bytes: Uint8Array;
      readonly name: string;
      readonly mimeType: string;
    }) {
      const cleanName =
        input.name
          .trim()
          .replaceAll(/[\\/\u0000]/g, "_")
          .slice(0, 255) || "file";
      const mimeType = input.mimeType.trim().toLowerCase() || "application/octet-stream";
      const isImage =
        isProviderSendTurnSupportedImageMimeType(mimeType) &&
        !isSvgAttachment({ name: cleanName, mimeType });
      const maxBytes = isImage
        ? PROVIDER_SEND_TURN_MAX_IMAGE_BYTES
        : PROVIDER_SEND_TURN_MAX_FILE_BYTES;
      if (input.bytes.byteLength === 0) return yield* refused("File is empty.");
      if (input.bytes.byteLength > maxBytes)
        return yield* refused(
          `File ${cleanName} exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.`,
        );
      const name =
        !isImage && isSvgAttachment({ name: cleanName, mimeType }) && !/\.svg$/i.test(cleanName)
          ? `${cleanName}.svg`
          : cleanName;
      const ext = isImage
        ? (inferImageExtension({ mimeType, fileName: name })?.replace(/^\./, "") ?? "png")
        : attachmentFileExtension(name).slice(1);
      const id = yield* save(input.bytes, ext, isImage ? "picture" : "file");
      return isImage
        ? {
            type: "image" as const,
            id,
            name,
            mimeType,
            sizeBytes: input.bytes.byteLength,
          }
        : {
            type: "file" as const,
            id,
            name,
            mimeType,
            sizeBytes: input.bytes.byteLength,
          };
    });
    return AvalonAttachmentStore.of({
      claim: Effect.fn("AvalonAttachmentStore.claim")(function* (attachments, owner, purpose) {
        // Only this caller's fresh uploads: a stored id from another chat is never re-attached.
        if (!attachments.every(AttachmentClaims.attachmentIsPendingUpload))
          return yield* refused("Attachments must be new uploads.");
        const claimed = yield* AttachmentClaims.claimPendingAttachments({
          threadId:
            purpose === "expenseReceipt" ? AVALON_RECEIPT_FILE_OWNER : AVALON_ATTACHMENT_OWNER,
          attachments,
          owner,
          move: true,
        }).pipe(
          Effect.provideContext(context),
          Effect.mapError((error) => refused(error.message)),
        );
        return {
          claimed,
          // The claim keeps order and kind; it renames the id and normalises name and type.
          attachments: attachments.flatMap((attachment, index) => {
            const stored = claimed.attachments[index];
            return stored === undefined
              ? []
              : [{ ...attachment, id: stored.id, name: stored.name, mimeType: stored.mimeType }];
          }),
        };
      }),
      release: Effect.fn("AvalonAttachmentStore.release")(({ claimed, attachments }) =>
        AttachmentClaims.releaseClaimedAttachments([
          ...claimed.claimedPaths,
          ...attachments.flatMap(({ id }) => billPhotoPreviewPath(attachmentsDir, id) ?? []),
        ]).pipe(
          Effect.andThen(AttachmentClaims.restoreMovedAttachments(claimed.moved)),
          Effect.provideContext(context),
        ),
      ),
      discardPending: Effect.fn("AvalonAttachmentStore.discardPending")((attachments) =>
        Effect.forEach(attachments, (attachment) => forgetPendingAttachment(attachment.id), {
          discard: true,
        }).pipe(Effect.provideContext(context)),
      ),
      storePage: Effect.fn("AvalonAttachmentStore.storePage")((html) => save(html, "html", "page")),
      storeFile: Effect.fn("AvalonAttachmentStore.storeFile")((bytes, extension) =>
        save(bytes, extension, "file"),
      ),
      storeImage: Effect.fn("AvalonAttachmentStore.storeImage")((bytes, extension = "png") =>
        save(bytes, extension, "picture"),
      ),
      storeUpload,
      copy: Effect.fn("AvalonAttachmentStore.copy")(function* (attachments) {
        const copies: Array<AvalonAttachment> = [];
        return yield* Effect.gen(function* () {
          for (const { id, name, mimeType } of attachments) {
            const path = resolveAttachmentPathById({ attachmentsDir, attachmentId: id });
            if (path === null) return yield* refused(`${name} is no longer stored.`);
            const bytes = yield* fs
              .readFile(path)
              .pipe(Effect.catch(() => refused(`${name} can't be read.`)));
            copies.push(yield* storeUpload({ bytes, name, mimeType }));
          }
          return copies;
        }).pipe(
          Effect.onError(() =>
            AttachmentClaims.releaseClaimedAttachments(pathsOf(copies.map((one) => one.id))).pipe(
              Effect.provideContext(context),
            ),
          ),
        );
      }),
      remove: Effect.fn("AvalonAttachmentStore.remove")((attachmentIds) =>
        AttachmentClaims.releaseClaimedAttachments(pathsOf(attachmentIds)).pipe(
          Effect.provideContext(context),
        ),
      ),
      stored: Effect.fn("AvalonAttachmentStore.stored")(function* (attachmentIds) {
        // `releaseClaimedAttachments` also deletes the text read from each file, beside it.
        const found = [];
        for (const path of pathsOf(attachmentIds).flatMap((one) => [one, `${one}.txt`])) {
          const info = yield* fs.stat(path).pipe(Effect.option);
          if (Option.isSome(info) && info.value.type === "File")
            found.push({ path, bytes: Number(info.value.size) });
        }
        return found;
      }),
    });
  }),
);
