import { AVALON_CHAT_PHOTO_MAX_EDGE } from "@t3tools/client-runtime/avalon/avalonPhotoFit";
import {
  clampFileAttachmentUploadBytes,
  fileAttachmentTooLargeMessage,
} from "@t3tools/client-runtime/state/attachments";
import { PROVIDER_SEND_TURN_MAX_IMAGE_BYTES } from "@t3tools/contracts/chatAttachment";
import { imageMimeType } from "@t3tools/shared/image";

import type { fitComposerImageFile, renderPhotoFile } from "../../../lib/composerImageFit";
import type {
  createComposerFileAttachment,
  DraftComposerAttachment,
  ownedComposerImageAttachment,
  persistComposerAttachmentFile,
  removePersistedComposerAttachmentFile,
  removeTemporaryCapture,
} from "../../../lib/composerImages";

/** The phone's own copy and photo steps (`avalonDeviceAttachmentSteps`). */
export interface AvalonLocalAttachmentSteps {
  readonly copy: typeof createComposerFileAttachment;
  readonly fit: typeof fitComposerImageFile;
  readonly persist: typeof persistComposerAttachmentFile;
  readonly remove: typeof removePersistedComposerAttachmentFile;
  readonly own: typeof ownedComposerImageAttachment;
}

export interface AvalonBillPhotoSteps {
  readonly render: typeof renderPhotoFile;
  readonly removeTemporary: typeof removeTemporaryCapture;
}

/** Unlike an ordinary file share, a bill photo must be readable as a picture by the agent. */
async function billJpeg(
  source: string,
  name: string,
  steps: AvalonLocalAttachmentSteps,
  photo: AvalonBillPhotoSteps,
) {
  try {
    const jpeg = await photo.render(source, "jpeg", { maxEdge: AVALON_CHAT_PHOTO_MAX_EDGE });
    const filename = `${name.replace(/\.[^.]+$/, "")}.jpg`;
    try {
      const fileUri = await steps.persist(jpeg.uri, filename, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES);
      return await steps.own({ fileUri, name: filename, mimeType: "image/jpeg" });
    } finally {
      await photo.removeTemporary(jpeg.uri);
    }
  } finally {
    await steps.remove(source);
  }
}

/**
 * A file already on this phone, made into a copy a chat's box owns the way the chat's own file
 * picker makes one (`pickComposerFiles`): copied within the limit first, so nothing unbounded is
 * read, then a photo at the chat's edge only when it is a supported image within the image limit.
 * Throws what to say.
 */
export async function avalonLocalAttachment(
  input: {
    readonly file: {
      readonly uri: string;
      readonly name: string;
      readonly mimeType: string;
      /** What the host or the system says it weighs; null when unknown. */
      readonly sizeBytes: number | null;
    };
    /** The message box's limit, as the host advertises it. */
    readonly maxBytes: number;
    readonly failed: string;
    readonly billPhoto?: AvalonBillPhotoSteps | undefined;
    readonly resolve?: Parameters<typeof fileAttachmentTooLargeMessage>[2];
  },
  steps: AvalonLocalAttachmentSteps,
): Promise<DraftComposerAttachment> {
  const { file, failed } = input;
  const limit = clampFileAttachmentUploadBytes(input.maxBytes);
  const name = file.name.trim().length > 0 ? file.name : "file";
  const mimeType = imageMimeType({ name, mimeType: file.mimeType });
  const maxBytes =
    mimeType === null && !input.billPhoto
      ? limit
      : Math.max(limit, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES);
  if (file.sizeBytes !== null && file.sizeBytes > maxBytes)
    throw new Error(fileAttachmentTooLargeMessage(name, maxBytes, input.resolve));
  const attachment = await steps.copy({
    uri: file.uri,
    name,
    mimeType: file.mimeType || "application/octet-stream",
    sizeBytes: file.sizeBytes,
    maxBytes,
  });
  if (mimeType === null || attachment.sizeBytes > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES)
    return input.billPhoto === undefined
      ? attachment
      : billJpeg(attachment.fileUri, name, steps, input.billPhoto);
  let fileUri = attachment.fileUri;
  try {
    const candidate = await steps
      .fit({ uri: fileUri, mimeType, maxEdge: AVALON_CHAT_PHOTO_MAX_EDGE })
      .catch(() => {
        throw new Error(failed);
      });
    if (candidate !== null && candidate.sizeBytes <= PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) {
      fileUri = await steps.persist(candidate.uri, name, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES);
      await steps.remove(attachment.fileUri);
    }
  } catch (cause) {
    await steps.remove(attachment.fileUri);
    throw cause;
  }
  return steps.own({ fileUri, name, mimeType });
}
