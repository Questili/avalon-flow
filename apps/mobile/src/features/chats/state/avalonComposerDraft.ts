import { avalonUnownedNoteDraft } from "@t3tools/client-runtime/avalon/avalonDraft";

interface StoredDrafts<Attachment> {
  readonly drafts: Record<string, { readonly attachments: ReadonlyArray<Attachment> }>;
}

/** Before the decoded stores are published, discard ownerless comments. Cleanup waits for
 * hydration and a durable write, then checks for other owners before deleting any file. */
export function dropOldNotes<Attachment>(
  persisted: StoredDrafts<Attachment> & {
    readonly cloudDrafts: { readonly signedOut: Record<string, StoredDrafts<Attachment>> };
  },
  persist: () => void,
  release: (attachments: ReadonlyArray<Attachment>) => void,
) {
  const removed: Array<ReadonlyArray<Attachment>> = [];
  for (const { drafts } of [persisted, ...Object.values(persisted.cloudDrafts.signedOut)]) {
    for (const [key, draft] of Object.entries(drafts)) {
      if (!avalonUnownedNoteDraft(key)) continue;
      removed.push(draft.attachments);
      delete drafts[key];
    }
  }
  if (removed.length > 0) {
    persist();
    release(removed.flat());
  }
}

/** The parts of a saved draft this reads; named here so the draft store can import this file. */
interface DraftWithFiles {
  readonly context?: { readonly version: 1; readonly records: ReadonlyArray<object> } | undefined;
  readonly attachments: ReadonlyArray<{ readonly id: string }>;
}

/**
 * A box that keeps files beside its text loses a file without losing a word: only the records
 * that pointed at it go, even when words the person pasted still name one.
 */
export function avalonDraftWithoutFile<Draft extends DraftWithFiles>(
  draft: Draft,
  id: string,
): Draft {
  const records = draft.context?.records.filter(
    (record) => !("attachmentId" in record) || record.attachmentId !== id,
  );
  return {
    ...draft,
    context: records === undefined || records.length === 0 ? undefined : { version: 1, records },
    attachments: draft.attachments.filter((attachment) => attachment.id !== id),
  };
}
