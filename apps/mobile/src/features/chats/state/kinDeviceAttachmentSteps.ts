import { fitComposerImageFile } from "../../../lib/composerImageFit";
import {
  createComposerFileAttachment,
  ownedComposerImageAttachment,
  persistComposerAttachmentFile,
  removePersistedComposerAttachmentFile,
} from "../../../lib/composerImages";
import type { KinLocalAttachmentSteps } from "./kinLocalAttachment";

/** The chat file picker's own steps, so a copy made here matches one picked in the chat. */
export const kinDeviceAttachmentSteps: KinLocalAttachmentSteps = {
  copy: createComposerFileAttachment,
  fit: fitComposerImageFile,
  persist: persistComposerAttachmentFile,
  remove: removePersistedComposerAttachmentFile,
  own: ownedComposerImageAttachment,
};
