import { KIN_CHAT_PHOTO_MAX_EDGE } from "@t3tools/client-runtime/kin/kinPhotoFit";
import { clampFileAttachmentUploadBytes } from "@t3tools/client-runtime/state/attachments";
import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts";

import {
  convertPastedImagesToAttachments,
  createComposerFileAttachment,
  type DraftComposerAttachment,
} from "../../../lib/composerImages";

/**
 * A file already on this phone as a chat's own picker hands one over, a copy the box owns: a photo
 * at a chat's edge, anything else as a file within the chat's limit. Throws what to say.
 */
export async function kinLocalAttachment(
  file: { readonly uri: string; readonly name: string; readonly mimeType: string },
  failed: string,
): Promise<DraftComposerAttachment> {
  if (file.mimeType.startsWith("image/")) {
    const { attachments, error } = await convertPastedImagesToAttachments({
      uris: [file.uri],
      maxEdge: KIN_CHAT_PHOTO_MAX_EDGE,
    });
    const [photo] = attachments;
    if (photo === undefined) throw new Error(error ?? failed);
    return { ...photo, name: file.name };
  }
  return createComposerFileAttachment({
    uri: file.uri,
    name: file.name,
    mimeType: file.mimeType,
    sizeBytes: null,
    maxBytes: clampFileAttachmentUploadBytes(PROVIDER_SEND_TURN_MAX_FILE_BYTES),
  });
}
