import type { AvalonFileSendOutcome } from "@t3tools/client-runtime/avalon/avalonFileSend";

import type { DraftComposerAttachment } from "../../../lib/composerImages";
import { appendComposerDraftAttachments } from "../../../state/use-composer-drafts";
import { avalonLocalAttachment, type AvalonLocalAttachmentSteps } from "./avalonLocalAttachment";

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

/** A file on this phone, copied as the chat's picker copies one and staged in the chat's box. */
export async function avalonStageLocalFile(
  input: Parameters<typeof avalonLocalAttachment>[0] & {
    readonly draftKey: string;
    readonly full: string;
  },
  steps: AvalonLocalAttachmentSteps,
): Promise<AvalonFileSendOutcome> {
  try {
    const attachment = await avalonLocalAttachment(input, steps);
    const refused = avalonStageInBox(input.draftKey, attachment, input.full);
    return refused === null ? { _tag: "staged" } : { _tag: "refused", message: refused };
  } catch (cause) {
    return { _tag: "refused", message: cause instanceof Error ? cause.message : input.failed };
  }
}
