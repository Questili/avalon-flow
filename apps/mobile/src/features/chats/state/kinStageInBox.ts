import type { DraftComposerAttachment } from "../../../lib/composerImages";
import { appendComposerDraftAttachments } from "../../../state/use-composer-drafts";

/**
 * Puts a copy in a chat's message box without sending it; `full` when the box had no room for it.
 * The box counts what it turned away; a copy it already holds is not turned away.
 */
export function kinStageInBox(
  draftKey: string,
  attachment: DraftComposerAttachment,
  full: string,
): string | null {
  return appendComposerDraftAttachments(draftKey, [attachment]) > 0 ? full : null;
}
