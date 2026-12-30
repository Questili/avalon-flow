import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { retainComposerAttachmentFileForPreview } from "../../../lib/composerAttachmentPreviewRetention";
import {
  isFileBackedComposerAttachment,
  type DraftComposerAttachment,
} from "../../../lib/composerImages";
import { avalonHostBack } from "./useAvalonHost";

/**
 * Uploads what was picked a moment ago. Android's pickers and camera are other apps, and a phone
 * that was away for a while comes back with a new connection, which cuts off an upload: it goes
 * again once the host is back. The phone's own copy is kept until then, as no draft holds it.
 */
export async function avalonSendPicked<T>(
  environmentId: EnvironmentId,
  picked: ReadonlyArray<DraftComposerAttachment>,
  send: () => Promise<T>,
): Promise<T> {
  const letGo = picked
    .filter(isFileBackedComposerAttachment)
    .map((one) => retainComposerAttachmentFileForPreview(one));
  try {
    return await send().catch(async (cause: unknown) => {
      if (await avalonHostBack(environmentId)) return send();
      throw cause;
    });
  } finally {
    for (const release of letGo) release();
  }
}
