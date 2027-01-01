import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_FILES,
  avalonFilesNameTaken,
  avalonNoteFileName,
} from "@t3tools/client-runtime/avalon/avalonFiles";
import { AvalonFileId } from "@t3tools/contracts/avalonChat";
import type { AvalonFileItem } from "@t3tools/contracts/avalonFiles";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { TextInput } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListSection } from "../../components/ui/ListSection";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { FormMessage, FormShell, NO_LINK, targetOf } from "./components/AvalonFormShell";
import {
  AvalonWorkLoading,
  AvalonWorkTextField,
  useAvalonAskBeforeDiscard,
} from "./components/AvalonWorkPieces";
import { appAtomRegistry } from "../../state/atom-registry";
import { avalonFileTextOf } from "./state/avalonFileText";
import {
  avalonFiles,
  avalonFilesReleaseUploads,
  avalonFilesReportDone,
  avalonFilesUploadDrafts,
  avalonNoteDraft,
  useAvalonFileItem,
  useAvalonFilesChanges,
} from "./state/useAvalonFiles";
import { avalonHostConnected } from "./state/useAvalonHost";
import { useAvalonRetry } from "./state/useAvalonReconnect";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

export type AvalonFileNoteParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** The folder it is in, or is written in. */
  readonly parent: string;
  /** Set to change this note; unset writes a new one. */
  readonly id?: string;
};

const decodeFileId = Schema.decodeUnknownOption(AvalonFileId);

/** The note as it was when opened to change; a save over anything newer is refused. */
interface Was {
  readonly item: AvalonFileItem;
  readonly text: string;
}

/** New note, and Change this on one: a name and plain words, kept in Files as a text file. */
export function AvalonFileNoteScreen({ route }: StaticScreenProps<AvalonFileNoteParams>) {
  const m = useMessages();
  const target = targetOf(route.params);
  const parent = Option.getOrNull(decodeFileId(route.params.parent));
  const id = route.params.id === undefined ? null : Option.getOrNull(decodeFileId(route.params.id));
  if (target === null || parent === null || (route.params.id !== undefined && id === null))
    return <FormMessage title={m(AVALON_FILES.title)}>{NO_LINK}</FormMessage>;
  return id === null ? (
    <NoteForm {...target} parent={parent} was={null} />
  ) : (
    <NoteChange {...target} parent={parent} id={id} />
  );
}

function NoteChange(
  props: AvalonWorkTarget & { readonly parent: AvalonFileId; readonly id: AvalonFileId },
) {
  const m = useMessages();
  const { environmentId } = props;
  const read = useAvalonFileItem(props, props.id);
  const { retry, reconnecting } = useAvalonRetry(environmentId);
  const held = Option.getOrNull(AsyncResult.value(read));
  const [was, setWas] = useState<Was | "failed" | null>(null);
  const url = held?.open?.url;
  const item = held?.item;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the note's words once, as they are when the form opens; what is typed after that is never replaced
  useEffect(() => {
    if (was !== null || url === undefined || item === undefined) return;
    const controller = new AbortController();
    void avalonFileTextOf(environmentId, url, controller.signal).then((text) => {
      if (controller.signal.aborted) return;
      // Words this phone can't read back exactly are never saved over.
      setWas(
        text === null || text.includes("\0") || text.includes("\uFFFD")
          ? "failed"
          : { item, text: text.replace(/\r\n?/g, "\n") },
      );
    });
    return () => controller.abort();
  }, [was, environmentId, url, item]);
  if (was === null || was === "failed")
    return (
      <FormMessage title={item?.name ?? m(AVALON_FILES.title)}>
        {was === "failed" || AsyncResult.isFailure(read) ? (
          <AvalonLoadFailed
            title={m(AVALON_FILES.openFailed)}
            cause={AsyncResult.isFailure(read) ? read : null}
            retrying={reconnecting}
            onRetry={() =>
              retry(() => {
                setWas(null);
                appAtomRegistry.refresh(
                  avalonFiles.item({ environmentId, input: { orgId: props.orgId, id: props.id } }),
                );
              })
            }
          />
        ) : (
          <AvalonWorkLoading label={m(AVALON_FILES.opening)} />
        )}
      </FormMessage>
    );
  return <NoteForm {...props} was={was} {...(item === undefined ? {} : { now: item })} />;
}

function NoteForm(
  props: AvalonWorkTarget & {
    readonly parent: AvalonFileId;
    readonly was: Was | null;
    /** The note as Files has it now, where one is being changed. */
    readonly now?: AvalonFileItem;
  },
) {
  const { environmentId, orgId, parent, was } = props;
  const navigation = useNavigation();
  const m = useMessages();
  const target = { environmentId, orgId };
  const changes = useAvalonFilesChanges(target, m);
  const siblings = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(avalonFiles.list({ environmentId, input: { orgId, folderId: parent } })),
    ),
  );
  const [name, setName] = useState("");
  const [text, setText] = useState(was?.text ?? "");
  const [saving, setSaving] = useState(false);
  const sending = useRef(false);
  const [problem, setProblem] = useState<string | null>(null);
  const typed = was === null ? name.trim() !== "" || text.trim() !== "" : text !== was.text;
  const leave = useAvalonAskBeforeDiscard(typed, undefined, saving);

  /** Null once it is in Files; else why not, with every word still here. */
  const send = async (): Promise<string | null> => {
    const { now } = props;
    if (
      was !== null &&
      (now === undefined ||
        now.changedAt !== was.item.changedAt ||
        now.name !== was.item.name ||
        now.parentId !== was.item.parentId)
    )
      return m(AVALON_FILES.noteMoved);
    const fileName = was === null ? avalonNoteFileName(name) : was.item.name;
    const clash =
      was === null ? avalonFilesNameTaken(siblings?.items ?? [], fileName, null, m) : null;
    if (clash !== null) return clash;
    if (!avalonHostConnected(environmentId)) return m(AVALON_FILES.noteOffline);
    const sent = await avalonFilesUploadDrafts(environmentId, [
      await avalonNoteDraft(fileName, text),
    ]);
    if (sent._tag === "failed") return m(AVALON_FILES.noteNotSaved);
    const outcome = await changes.upload(
      parent,
      sent.attachments,
      async () => (was === null ? null : "version"),
      "note",
    );
    if (outcome?._tag !== "done") await avalonFilesReleaseUploads(environmentId, sent.attachments);
    // A note of theirs by that name the list didn't show: theirs to open, never written over.
    if (outcome === null)
      return avalonFilesNameTaken([{ id: parent, name: fileName }], fileName, null, m);
    return avalonFilesReportDone(target, outcome);
  };
  const save = async () => {
    if (sending.current) return;
    sending.current = true;
    setSaving(true);
    setProblem(null);
    const refused = await send().catch(() => m(AVALON_FILES.noteNotSaved));
    sending.current = false;
    setSaving(false);
    if (refused !== null) return setProblem(refused);
    leave();
    navigation.goBack();
  };

  const waits =
    text.trim() === ""
      ? m(AVALON_FILES.noteEmpty)
      : was === null && name.trim() === ""
        ? m(AVALON_FILES.noteUnnamed)
        : null;
  return (
    <FormShell
      title={was === null ? m(AVALON_FILES.newNote) : was.item.name}
      submit={m(AVALON_FILES.noteSave)}
      saving={saving}
      canSave={typed && waits === null && changes.canChange}
      guardBack={typed || saving}
      problem={problem}
      onSave={() => void save()}
    >
      {was === null ? (
        <ListSection>
          <AvalonWorkTextField
            label={m(AVALON_FILES.noteName)}
            value={name}
            autoFocus
            maxLength={250}
            disabled={saving}
            onChangeText={(next) => {
              setName(next);
              setProblem(null);
            }}
          />
        </ListSection>
      ) : null}
      <ListSection>
        <TextInput
          multiline
          scrollEnabled={false}
          accessibilityLabel={m(AVALON_FILES.noteText)}
          placeholder={m(AVALON_FILES.noteText)}
          value={text}
          editable={!saving}
          onChangeText={(next) => {
            setText(next);
            setProblem(null);
          }}
          placeholderTextColorClassName="accent-placeholder"
          textAlignVertical="top"
          className="min-h-48 px-4 py-3 font-sans text-base leading-normal text-foreground"
        />
      </ListSection>
      {typed && waits !== null ? (
        <Text textRole="footnote" className="px-4 text-foreground-muted">
          {waits}
        </Text>
      ) : null}
    </FormShell>
  );
}
