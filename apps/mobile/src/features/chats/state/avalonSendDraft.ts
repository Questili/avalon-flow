import {
  appendComposerDraftAttachments,
  clearComposerDraftContent,
  getComposerDraftSnapshot,
  scheduleUnusedComposerAttachmentCleanup,
  setComposerDraftText,
  updateComposerDraftSettings,
  type ComposerDraft,
} from "../../../state/use-composer-drafts";

type Enqueued =
  | {
      readonly _tag: "queued";
      readonly entry: { readonly clientMessageId: string };
      readonly saved: boolean;
    }
  | { readonly _tag: "full" | "too_long" };

export type AvalonSendDraftOutcome = "sent" | "notSaved" | "full" | "tooLong" | "failed";

/**
 * Hands what the box held at Send to the outbox. With files the box keeps them until the outbox
 * has the message, then loses only what was sent; `emptied` (words alone, gone at the tap) leaves
 * the box as it is now. Capacity, length, save and unexpected failures stay distinct so the
 * composer can explain why the draft stayed.
 */
export async function sendAvalonDraft(
  draftKey: string,
  sent: ComposerDraft,
  enqueue: () => Promise<Enqueued>,
  discard: (clientMessageId: string) => Promise<string | null>,
  emptied = false,
): Promise<AvalonSendDraftOutcome> {
  try {
    return await handOver(draftKey, sent, enqueue, discard, emptied);
  } catch {
    return "failed";
  }
}

async function handOver(
  draftKey: string,
  sent: ComposerDraft,
  enqueue: () => Promise<Enqueued>,
  discard: (clientMessageId: string) => Promise<string | null>,
  emptied: boolean,
): Promise<AvalonSendDraftOutcome> {
  const queued = await enqueue();
  if (queued._tag !== "queued") return queued._tag === "full" ? "full" : "tooLong";
  // Unsaved, a restart would lose it, so it is withdrawn and stays here; one a delivery already
  // took can't be, so it is sent as any other.
  if (!queued.saved && (await discard(queued.entry.clientMessageId)) !== null) return "notSaved";
  if (emptied) return "sent";
  const now = getComposerDraftSnapshot(draftKey);
  const ids = sent.attachments.map((attachment) => attachment.id);
  if (!now.text.startsWith(sent.text) || ids.some((id, at) => now.attachments[at]?.id !== id))
    return "sent";
  const typed = now.text.slice(sent.text.length);
  const added = now.attachments.slice(ids.length);
  clearComposerDraftContent(draftKey, { deferAttachmentCleanup: true });
  if (typed.length > 0) setComposerDraftText(draftKey, typed);
  appendComposerDraftAttachments(draftKey, added, { restore: true });
  // The clear drops an emptied draft's mark; back before any save, or a reload links its files.
  if (now.inlineReferences === false)
    updateComposerDraftSettings(draftKey, { inlineReferences: false });
  // The outbox entry owns the uploads now; only this device's copies are swept.
  scheduleUnusedComposerAttachmentCleanup(
    sent.attachments.map(
      ({ uploadedAttachmentId: _id, uploadEnvironmentId: _environment, ...local }) => local,
    ),
  );
  return "sent";
}
