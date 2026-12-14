import type { KinFileSendOutcome } from "@t3tools/client-runtime/kin/kinFileSend";

import type { DraftComposerAttachment } from "../../../lib/composerImages";
import { appendComposerDraftAttachments } from "../../../state/use-composer-drafts";
import { kinLocalAttachment, type KinLocalAttachmentSteps } from "./kinLocalAttachment";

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

/** A file on this phone, copied as the chat's picker copies one and staged in the chat's box. */
export async function kinStageLocalFile(
  input: Parameters<typeof kinLocalAttachment>[0] & {
    readonly draftKey: string;
    readonly full: string;
  },
  steps: KinLocalAttachmentSteps,
): Promise<KinFileSendOutcome> {
  try {
    const attachment = await kinLocalAttachment(input, steps);
    const refused = kinStageInBox(input.draftKey, attachment, input.full);
    return refused === null ? { _tag: "staged" } : { _tag: "refused", message: refused };
  } catch (cause) {
    return { _tag: "refused", message: cause instanceof Error ? cause.message : input.failed };
  }
}
