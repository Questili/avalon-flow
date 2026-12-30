import { AVALON_FILE_SEND } from "@t3tools/client-runtime/avalon/avalonFileSend";
import { avalonBillIsPdf } from "@t3tools/client-runtime/avalon/avalonBills";
import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import type { M } from "gt-react-native";

import { appAtomRegistry } from "../../../state/atom-registry";
import type { DraftComposerAttachment } from "../../../lib/composerImages";
import {
  appendComposerDraftAttachments,
  getComposerDraftSnapshot,
  composerDraftsAtom,
  flushComposerDrafts,
  mergeComposerDraftContentState,
  schedulePersistComposerState,
  scheduleUnusedComposerAttachmentCleanup,
  undoComposerDraftMerge,
  waitForComposerDraftsLoaded,
} from "../../../state/use-composer-drafts";
import {
  avalonLocalAttachment,
  type AvalonLocalAttachmentSteps,
  type AvalonBillPhotoSteps,
} from "./avalonLocalAttachment";
import { avalonSharedCopies, type AvalonSharedBatch } from "./avalonSharedFile";

/**
 * Puts a copy in a chat's message box without sending it; `full` when the box had no room for it.
 * The box counts what it turned away; a copy it already holds is not turned away. Once `signal`
 * has ended the send, the copy is let go instead.
 */
export function avalonStageInBox(
  draftKey: string,
  attachment: DraftComposerAttachment,
  full: string,
  signal?: AbortSignal,
): string | null {
  if (signal?.aborted === true) {
    scheduleUnusedComposerAttachmentCleanup([attachment]);
    return full;
  }
  return appendComposerDraftAttachments(draftKey, [attachment]) > 0 ? full : null;
}

/**
 * Why bills can't go in a chat's box, asked before the chat opens; null once it is ready for them.
 * Shared files are put there first, as many as are missing; else there must be room to pick one.
 */
export async function avalonBillsBoxProblem(
  draftKey: string,
  shared: { readonly stage: (key: string) => Promise<string | null> } | undefined,
  full: string,
): Promise<string | null> {
  if (shared !== undefined) return shared.stage(draftKey);
  await waitForComposerDraftsLoaded();
  const { attachments } = getComposerDraftSnapshot(draftKey);
  return attachments.length >= PROVIDER_SEND_TURN_MAX_ATTACHMENTS ? full : null;
}

/** Keep the incoming share until the whole batch is in the chosen, still-active draft. */
export async function avalonSharedFileDraft(
  batch: AvalonSharedBatch,
  key: string,
  maxBytes: number,
  m: M,
  steps: AvalonLocalAttachmentSteps,
  options: { readonly active: () => boolean; readonly bill?: AvalonBillPhotoSteps },
): Promise<string | null> {
  const remove = async (draft: DraftComposerAttachment) => {
    if (draft.fileUri !== undefined) await steps.remove(draft.fileUri);
  };
  const failed = m(AVALON_FILES.uploadFailed);
  const full = m(AVALON_FILE_SEND.full);
  try {
    await waitForComposerDraftsLoaded();
    if (!options.active()) return failed;
    // A receipt can outlive one or all attachments. Only skip the individual copies still present.
    const before = getComposerDraftSnapshot(key);
    const files = batch.files.map((file, index) => ({ ...file, id: `${batch.id}-${index}` }));
    const present = new Set(before.attachments.map((file) => file.id));
    const missing = files.filter((file) => !present.has(file.id));
    if (before.attachments.length + missing.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS)
      return full;
    const attachments = await avalonSharedCopies(
      missing,
      async (file) => {
        const copy = await avalonLocalAttachment(
          {
            file: { ...file, sizeBytes: null },
            maxBytes,
            failed,
            resolve: m,
            billPhoto: avalonBillIsPdf(file) ? undefined : options.bill,
          },
          steps,
        );
        return { ...copy, id: file.id };
      },
      remove,
    );
    const snapshot = getComposerDraftSnapshot(key);
    if (
      !options.active() ||
      snapshot.attachments.length + attachments.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS
    ) {
      await Promise.all(attachments.map(remove));
      return options.active() ? full : failed;
    }
    // Setting inlineReferences on an empty box alone drops the empty draft. Seed the merge itself.
    const current = appAtomRegistry.get(composerDraftsAtom);
    const next = mergeComposerDraftContentState(
      { ...current, [key]: { ...snapshot, inlineReferences: false } },
      key,
      {
        text: "",
        attachments,
        ...(snapshot.importedShareIds?.includes(batch.id) ? {} : { sourceShareId: batch.id }),
      },
    );
    const merged = next[key]!;
    appAtomRegistry.set(composerDraftsAtom, next);
    schedulePersistComposerState();
    let saved = false;
    try {
      await flushComposerDrafts();
      const held = getComposerDraftSnapshot(key).attachments;
      saved = options.active() && files.every((file) => held.some((one) => one.id === file.id));
      return saved ? null : failed;
    } finally {
      if (!saved) {
        await undoComposerDraftMerge(key, snapshot, merged);
        scheduleUnusedComposerAttachmentCleanup(attachments);
      }
    }
  } catch {
    return failed;
  }
}
