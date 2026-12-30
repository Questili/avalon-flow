import { AVALON_CHECK_CONNECTION } from "@t3tools/client-runtime/avalon/avalonAnswers";
import type { AvalonAttachment } from "@t3tools/contracts/avalonChat";

import type { PrepareTurnAttachmentsResult } from "../../../lib/attachmentUpload";
import type { DraftComposerAttachment } from "../../../lib/composerImages";

// `lib/attachmentUpload.ts` throws this when a draft's file is gone; retrying can't help, so say it.
const LOST_FILE = /^'.+' is no longer available\. Attach the image again\.$/;

/**
 * The alert for attachments that didn't upload. Causes are internal (an interrupted fiber, an
 * HTTP status, a dropped socket), so the reader gets plain words and a next step instead.
 */
export function avalonAttachmentFailure(
  error: unknown,
  kinds: ReadonlyArray<string>,
  /** Where the files wait for another try. */
  where = "in the message box",
): { readonly title: string; readonly message: string } {
  const what = kinds.every((kind) => kind === "image")
    ? kinds.length === 1
      ? "the photo"
      : "the photos"
    : kinds.length === 1
      ? "the file"
      : "the files";
  const lost = error instanceof Error && LOST_FILE.test(error.message) ? error.message : null;
  const still = kinds.length === 1 ? "It's" : "They're";
  return {
    title: `Couldn't send ${what}`,
    message: lost ?? `${AVALON_CHECK_CONNECTION} ${still} still ${where}.`,
  };
}

export type AvalonResolvedAttachments =
  | { readonly _tag: "ready"; readonly attachments: ReadonlyArray<AvalonAttachment> }
  | { readonly _tag: "unready" }
  | { readonly _tag: "unmatched" };

/**
 * Extracts host-uploaded attachment references from a prepared turn result, distinguishing
 * abandoned/unready media from unmatched or inline-only references so Send never fails silently.
 */
export function avalonResolveUploadedAttachments(
  prepared: PrepareTurnAttachmentsResult,
  fitted: ReadonlyArray<Pick<DraftComposerAttachment, "id">>,
  onLinkImage?: (uploadedId: string, draftId: string) => void,
): AvalonResolvedAttachments {
  if (prepared.status !== "ready") return { _tag: "unready" };
  const references = prepared.attachments.flatMap((uploaded, index): Array<AvalonAttachment> => {
    if ("dataUrl" in uploaded) return [];
    const { id, name, mimeType, sizeBytes } = uploaded;
    const draftId = fitted[index]?.id;
    if (draftId !== undefined) onLinkImage?.(id, draftId);
    return [{ type: uploaded.type, id, name, mimeType, sizeBytes }];
  });
  return references.length === fitted.length
    ? { _tag: "ready", attachments: references }
    : { _tag: "unmatched" };
}
