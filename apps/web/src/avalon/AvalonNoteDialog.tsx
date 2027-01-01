import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_FILES,
  avalonFilesNameTaken,
  avalonNoteFileName,
  avalonNoteMine,
  type AvalonFilesOutcome,
} from "@t3tools/client-runtime/avalon/avalonFiles";
import { AVALON_UNDO_MS } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import { avalonSessionEnds } from "@t3tools/client-runtime/avalon/avalonSessionEnd";
import type { AvalonFileId } from "@t3tools/contracts/avalonChat";
import type { AvalonFileItem } from "@t3tools/contracts/avalonFiles";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { releaseAttachmentUpload } from "../lib/attachmentUploadQueue";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { ACTION_ICONS } from "./avalonActionIcons";
import { useAvalonLeaveGuard } from "./AvalonFormDiscard";
import { AvalonSettingsFormDialog } from "./settings/AvalonSettingsControls";
import { toastAvalonUndo } from "./avalonUndoToast";
import { uploadAvalonFile, useAvalonFileLines, useAvalonFilesChanges } from "./useAvalonFiles";
import { avalonHostConnected } from "./useAvalonHost";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** The note as it was when opened to change; a save over anything newer is refused. */
interface Was {
  readonly item: Pick<AvalonFileItem, "id" | "name" | "parentId" | "changedAt">;
  readonly text: string;
}
interface Held {
  /** Where it was opened: one folder, or one file, of one company on one connection. */
  readonly at: string;
  readonly name: string;
  readonly text: string;
  readonly was: Was | null;
}

/** The note being written. It outlives its page, which a reconnect mounts again. */
const noteAtom = Atom.make<Held | null>(null).pipe(Atom.keepAlive);
avalonSessionEnds.onEnd(({ orgId: environmentId }) => {
  const held = appAtomRegistry.get(noteAtom);
  if (held?.at.startsWith(`${environmentId}:`) === true) appAtomRegistry.set(noteAtom, null);
});

export const openAvalonNote = (at: string, was: Was | null) =>
  appAtomRegistry.set(noteAtom, { at, name: was?.item.name ?? "", text: was?.text ?? "", was });

type Props = AvalonWorkTarget & {
  readonly at: string;
  readonly folderId: AvalonFileId;
  /** The note as Files has it now, where one is being changed. */
  readonly now?: AvalonFileItem;
  /** A clash with a name already in the folder, said before the host is asked. */
  readonly taken?: (name: string) => string | null;
  readonly onSaved: (outcome: AvalonFilesOutcome) => void;
};

/** New note, and Change this on one: a name and plain words, kept in Files as a text file. */
export function AvalonNoteDialog(props: Props) {
  const held = useAtomValue(noteAtom);
  return held?.at === props.at ? <NoteForm {...props} held={held} /> : null;
}

function NoteForm(props: Props & { readonly held: Held }) {
  const { environmentId, held } = props;
  const { name, text, was } = held;
  const m = useMessages();
  const changes = useAvalonFilesChanges(props, m);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (next: Partial<Pick<Held, "name" | "text">>) => {
    setProblem(null);
    appAtomRegistry.update(noteAtom, (now) => (now?.at === held.at ? { ...now, ...next } : now));
  };
  const close = () => appAtomRegistry.update(noteAtom, (now) => (now?.at === held.at ? null : now));
  const typed = was === null ? name.trim() !== "" || text.trim() !== "" : text !== was.text;
  const leave = useAvalonLeaveGuard(typed, close);

  const send = async (): Promise<string | null> => {
    const now = props.now;
    if (
      was !== null &&
      (now === undefined ||
        now.changedAt !== was.item.changedAt ||
        now.name !== was.item.name ||
        now.parentId !== was.item.parentId)
    )
      return m(AVALON_FILES.noteMoved);
    const fileName = was === null ? avalonNoteFileName(name) : was.item.name;
    const clash = was === null ? (props.taken?.(fileName) ?? null) : null;
    if (clash !== null) return clash;
    const ids = new Set<string>();
    try {
      const file = new File([text], fileName, { type: "text/plain" });
      const attached = await uploadAvalonFile(environmentId, file, ids, "").catch(() => null);
      if (attached === null)
        return m(
          avalonHostConnected(environmentId) ? AVALON_FILES.noteNotSaved : AVALON_FILES.noteOffline,
        );
      const outcome = await changes.upload(
        props.folderId,
        [attached],
        async () => (was === null ? null : "version"),
        "note",
      );
      // A note of theirs by that name the list didn't show: theirs to open, never written over.
      if (outcome === null)
        return avalonFilesNameTaken([{ id: props.folderId, name: fileName }], fileName, null, m);
      if (outcome._tag !== "done") return outcome.text;
      close();
      props.onSaved(outcome);
      return null;
    } finally {
      for (const id of ids) releaseAttachmentUpload(id);
    }
  };

  return (
    <AvalonSettingsFormDialog
      title={was === null ? m(AVALON_FILES.newNote) : was.item.name}
      submitLabel={m(AVALON_FILES.noteSave)}
      busy={busy}
      notReady={
        !typed
          ? ""
          : text.trim() === ""
            ? m(AVALON_FILES.noteEmpty)
            : name.trim() === ""
              ? m(AVALON_FILES.noteUnnamed)
              : null
      }
      problem={problem}
      typed={typed}
      onSubmit={() => {
        if (sending.current) return;
        sending.current = true;
        setBusy(true);
        setProblem(null);
        void send()
          .catch(() => m(AVALON_FILES.noteNotSaved))
          .then((refusal) => {
            sending.current = false;
            setBusy(false);
            setProblem(refusal);
          });
      }}
      onClose={close}
      over={leave}
    >
      {was === null ? (
        <Input
          aria-label={m(AVALON_FILES.noteName)}
          placeholder={m(AVALON_FILES.noteName)}
          value={name}
          autoFocus
          disabled={busy}
          maxLength={250}
          onChange={(event) => set({ name: event.target.value })}
        />
      ) : null}
      <Textarea
        aria-label={m(AVALON_FILES.noteText)}
        placeholder={m(AVALON_FILES.noteText)}
        rows={10}
        value={text}
        disabled={busy}
        autoFocus={was !== null}
        onChange={(event) => set({ text: event.target.value })}
      />
    </AvalonSettingsFormDialog>
  );
}

/** "Change this" on a note only this person ever wrote, and the form it opens. */
export function AvalonNoteChange(
  props: AvalonWorkTarget & {
    readonly item: AvalonFileItem;
    /** Its words as they are now; null while they are read. */
    readonly text: string | null;
    readonly me: string | null;
    readonly onChanged: () => void;
  },
) {
  const { item, text } = props;
  const m = useMessages();
  const changes = useAvalonFilesChanges(props, m);
  const lines = Option.getOrNull(AsyncResult.value(useAvalonFileLines(props, item.id)));
  const at = `${props.environmentId}:${props.orgId}:${item.id}`;
  if (item.parentId === null) return null;
  const mine = changes.canChange && avalonNoteMine(item, lines?.changes ?? [], props.me);
  return (
    <>
      {text === null || !mine ? null : (
        <Button
          size="sm"
          variant="outline"
          aria-label={m(AVALON_FILES.noteChange)}
          onClick={() => openAvalonNote(at, { item, text: text.replace(/\r\n?/g, "\n") })}
        >
          <ACTION_ICONS.edit />
          <span className="hidden sm:inline">{m(AVALON_FILES.noteChange)}</span>
        </Button>
      )}
      <AvalonNoteDialog
        environmentId={props.environmentId}
        orgId={props.orgId}
        at={at}
        folderId={item.parentId}
        now={item}
        onSaved={(outcome) => {
          props.onChanged();
          if (outcome._tag !== "done") return;
          const { batchId } = outcome;
          toastAvalonUndo({
            title: outcome.text,
            timeout: AVALON_UNDO_MS,
            undone: m(msg("Undone")),
            undo:
              batchId === null
                ? null
                : async () => {
                    const undone = await changes.undo(batchId);
                    props.onChanged();
                    return undone._tag === "done" ? null : undone.text;
                  },
          });
        }}
      />
    </>
  );
}
