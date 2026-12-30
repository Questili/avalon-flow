import {
  avalonComposerDraftGoesWith,
  avalonComposerDraftKey,
  avalonDraftJoin,
  avalonDraftPrefill,
  AVALON_COMPOSER_DRAFT_PREFIX,
} from "@t3tools/client-runtime/avalon/avalonDraft";
import { avalonChatDraftLine } from "@t3tools/client-runtime/avalon/avalonChatListRows";
import { useAtomValue } from "@effect/atom-react";
import { ensureInlineContextReferences } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { collectComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import * as Atom from "effect/reactivity/Atom";
import { useMessages } from "gt-react";

import {
  type ComposerThreadDraftState,
  DraftId,
  useComposerDraftStore,
} from "../composerDraftStore";
import { fileContextReference } from "../lib/composerContextRecords";
import { appAtomRegistry } from "../rpc/atomRegistry";

/** An Avalon chat's words and files sit in T3's composer drafts, which outlast a reload, as on the phone. */
export const avalonAttachmentTarget = (draftKey: string) =>
  DraftId.make(avalonComposerDraftKey(draftKey));

/**
 * The words a person typed in an Avalon box. Avalon attaches files without inline links, but T3's store
 * appends one per file when it restores a saved draft; the box has no chips, so those are cut off
 * again. Only a tail the restore would have appended goes, so pasted links and spacing stay.
 */
function avalonTypedDraftText(
  draft: Pick<ComposerThreadDraftState, "prompt" | "files"> | undefined,
): string {
  if (draft === undefined) return "";
  const { prompt, files } = draft;
  if (files.length === 0 || !prompt.includes("](t3-context:")) return prompt;
  const occurrences = collectComposerContextReferences(prompt);
  const linked = new Set<string>(occurrences.map((occurrence) => occurrence.contextId));
  // Files attached since the restore have no link, and the restore never added one for them.
  const references = files
    .map(fileContextReference)
    .filter((reference) => linked.has(reference.contextId));
  const own = new Set(references.map((reference) => reference.contextId));
  for (const occurrence of occurrences) {
    if (!own.has(occurrence.contextId)) continue;
    // The restore puts a space before a link only when the words end without one.
    const cuts = prompt[occurrence.start - 1] === " " ? [occurrence.start - 1] : [];
    for (const cut of [...cuts, occurrence.start]) {
      const typed = prompt.slice(0, cut);
      if (ensureInlineContextReferences(typed, references) === prompt) return typed;
    }
  }
  return prompt;
}

const draftText = (state: ReturnType<typeof useComposerDraftStore.getState>, draftKey: string) =>
  avalonTypedDraftText(state.draftsByThreadKey[avalonComposerDraftKey(draftKey)]);

export const avalonDraftAtom = Atom.family((key: string) =>
  Atom.writable(
    (get) => {
      get.addFinalizer(
        useComposerDraftStore.subscribe((state, previous) => {
          const text = draftText(state, key);
          if (text !== draftText(previous, key)) get.setSelf(text);
        }),
      );
      return draftText(useComposerDraftStore.getState(), key);
    },
    (_ctx, text: string) =>
      useComposerDraftStore.getState().setPrompt(avalonAttachmentTarget(key), text),
  ).pipe(Atom.withLabel("avalon:draft")),
);

/**
 * What a chat's row shows of this browser's unsent draft there: its first line, else what files it
 * holds; null when the box is empty, so sending or deleting it clears the row.
 */
export function useAvalonChatDraftLine(draftKey: string): string | null {
  const m = useMessages();
  const text = useAtomValue(avalonDraftAtom(draftKey));
  // A string, so the store hands back the same value until the counts change.
  const held = useComposerDraftStore((state) => {
    const draft = state.draftsByThreadKey[avalonComposerDraftKey(draftKey)];
    return draft === undefined ? "0:0" : `${draft.images.length}:${draft.files.length}`;
  });
  const [images = 0, files = 0] = held.split(":").map(Number);
  const attachments = [
    ...Array.from({ length: images }, () => ({ type: "image" })),
    ...Array.from({ length: files }, () => ({ type: "file" })),
  ];
  return avalonChatDraftLine({ text, attachments }, m);
}

/** A picture or file still being written to storage, or a file, would not come back whole. */
export function hasUnsentAvalonDraft(): boolean {
  for (const [key, draft] of Object.entries(useComposerDraftStore.getState().draftsByThreadKey)) {
    if (!key.startsWith(AVALON_COMPOSER_DRAFT_PREFIX)) continue;
    if (draft.prompt.trim().length > 0 || draft.images.length + draft.files.length > 0) return true;
  }
  return false;
}
export { avalonDraftKey } from "@t3tools/client-runtime/avalon/avalonDraft";

/**
 * Per chat box: files handed over from elsewhere in Avalon Flow (Files' Send to chat), which the box
 * takes through its own picker path, with its limits, once it is on screen.
 */
export const avalonIncomingFilesAtom = Atom.family((draftKey: string) =>
  Atom.make<ReadonlyArray<File>>([]).pipe(
    Atom.keepAlive,
    Atom.withLabel(`avalon:incoming:${draftKey}`),
  ),
);

/** Empties one chat's box: what it held was copied, or let go with the chat. */
export function clearAvalonDraft(draftKey: string) {
  useComposerDraftStore.getState().clearComposerContent(avalonAttachmentTarget(draftKey));
}

/** A host removed from this browser takes its unsent drafts with it (`avalonDraftGoesWith`). */
export function clearAvalonDraftsEnvironment(environmentId: EnvironmentId) {
  const store = useComposerDraftStore.getState();
  for (const key of Object.keys(store.draftsByThreadKey)) {
    if (avalonComposerDraftGoesWith(key, environmentId))
      store.clearComposerContent(DraftId.make(key));
  }
}

/** Readies a message in a chat's box for the owner to send, unless it is already there. */
export function prefillAvalonDraft(
  environmentId: EnvironmentId,
  orgId: string,
  chatId: string,
  body: string,
) {
  const atom = avalonDraftAtom(`${environmentId}:${orgId}:${chatId}`);
  appAtomRegistry.set(atom, avalonDraftPrefill(appAtomRegistry.get(atom), body));
}

/** Puts an unsent body back in the draft, ahead of anything typed since. */
export function restoreDraft(key: string, body: string) {
  const atom = avalonDraftAtom(key);
  appAtomRegistry.set(atom, avalonDraftJoin(appAtomRegistry.get(atom), body));
}
