import { fitComposerImageFile, renderPhotoFile } from "../../../lib/composerImageFit";
import {
  createComposerFileAttachment,
  ownedComposerImageAttachment,
  persistComposerAttachmentFile,
  removePersistedComposerAttachmentFile,
  removeTemporaryCapture,
} from "../../../lib/composerImages";
import type { AvalonBillPhotoSteps, AvalonLocalAttachmentSteps } from "./avalonLocalAttachment";

/** The chat file picker's own steps, so a copy made here matches one picked in the chat. */
export const avalonDeviceAttachmentSteps: AvalonLocalAttachmentSteps = {
  copy: createComposerFileAttachment,
  fit: fitComposerImageFile,
  persist: persistComposerAttachmentFile,
  remove: removePersistedComposerAttachmentFile,
  own: ownedComposerImageAttachment,
};

export const avalonBillPhotoSteps: AvalonBillPhotoSteps = {
  render: renderPhotoFile,
  removeTemporary: removeTemporaryCapture,
};
