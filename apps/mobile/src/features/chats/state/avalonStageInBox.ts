import { AVALON_FILE_SEND } from "@t3tools/client-runtime/avalon/avalonFileSend";
import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts";
import type { M } from "gt-react-native";

import type { DraftComposerAttachment } from "../../../lib/composerImages";
import {
  appendComposerDraftAttachments,
  getComposerDraftSnapshot,
  mergeComposerDraftContent,
  waitForComposerDraftsLoaded,
} from "../../../state/use-composer-drafts";
import { avalonLocalAttachment, type AvalonLocalAttachmentSteps } from "./avalonLocalAttachment";
import { avalonSharedCopies, type AvalonSharedBatch } from "./avalonSharedFile";

/**
 * Puts a copy in a chat's message box without sending it; `full` when the box had no room for it.
 * The box counts what it turned away; a copy it already holds is not turned away.
 */
export function avalonStageInBox(
  draftKey: string,
  attachment: DraftComposerAttachment,
  full: string,
): string | null {
  return appendComposerDraftAttachments(draftKey, [attachment]) > 0 ? full : null;
}

/** One persisted, unsent draft. The receipt makes retrying a failed disk write idempotent. */
export async function avalonSharedFileDraft(
  batch: AvalonSharedBatch,
  key: string,
  maxBytes: number,
  m: M,
  steps: AvalonLocalAttachmentSteps,
): Promise<string | null> {
  const remove = async (draft: DraftComposerAttachment) => {
    if (draft.fileUri !== undefined) await steps.remove(draft.fileUri);
  };
  const failed = m(AVALON_FILES.uploadFailed);
  const full = m(AVALON_FILE_SEND.full);
  try {
    await waitForComposerDraftsLoaded();
    const before = getComposerDraftSnapshot(key);
    const retry = before.importedShareIds?.includes(batch.id);
    if (
      !retry &&
      before.attachments.length + batch.files.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS
    )
      return full;
    const attachments = retry
      ? []
      : await avalonSharedCopies(
          batch.files,
          (file) =>
            avalonLocalAttachment(
              {
                file: { ...file, sizeBytes: null },
                maxBytes,
                failed,
                resolve: m,
              },
              steps,
            ),
          remove,
        );
    const current = getComposerDraftSnapshot(key);
    if (current.attachments.length + attachments.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      await Promise.all(attachments.map(remove));
      return full;
    }
    const result = await mergeComposerDraftContent(key, {
      text: "",
      attachments,
      sourceShareId: batch.id,
    });
    return result.skippedAttachmentCount === 0 ? null : full;
  } catch {
    return failed;
  }
}
