import { useAtomValue } from "@effect/atom-react";
import { avalonComposerDraftKey } from "@t3tools/client-runtime/avalon/avalonDraft";
import {
  AVALON_ENGINE_NOTES_COPY,
  avalonNoteBodyRuns,
  avalonNoteMentionNames,
  avalonNoteMentionTargets,
} from "@t3tools/client-runtime/avalon/engine/notes";
import { type AvalonAskAgent } from "@t3tools/client-runtime/avalon/avalonAskRecord";
import {
  avalonApplyMention,
  avalonMentionQuery,
  avalonMentionSharedText,
  type AvalonMentionTarget,
} from "@t3tools/client-runtime/avalon/avalonGroups";
import { avalonMentionUnclear } from "@t3tools/client-runtime/avalon/avalonMentions";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonAttachment } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineCard, AvalonEngineRow } from "@t3tools/contracts/avalonEngine";
import {
  AVALON_ENGINE_NOTE_BODY_MAX,
  type AvalonEngineRecordNote,
} from "@t3tools/contracts/avalonEngineNotes";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Chip } from "../../../components/ui/Chip";
import { type FilePreviewSource } from "../../../components/ui/FilePreviewModal";
import { IconButton } from "../../../components/ui/IconButton";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { Sheet } from "../../../components/ui/Sheet";
import { prepareTurnAttachments } from "../../../lib/attachmentUpload";
import { uploadComposerAttachmentShared } from "../../../state/composer-attachment-uploads";
import { startComposerDraftOperation } from "../../../state/composerDraftOperations";
import { useServerConfigs } from "../../../state/entities";
import { useComposerAttachmentActions } from "../../../state/use-composer-attachment-actions";
import {
  clearComposerDraft,
  composerDraftsLoadedAtom,
  setComposerDraftText,
  getComposerDraftSnapshot,
  removeComposerDraftAttachment,
  useComposerDraft,
} from "../../../state/use-composer-drafts";
import { AvalonAvatar } from "../components/AvalonAvatar";
import { AvalonWorkTextField, useAvalonSheetDiscard } from "../components/AvalonWorkPieces";
import { avalonAttachmentFailure } from "../state/avalonAttachmentFailure";
import { useAvalonDraftFilesBesideText } from "../state/useAvalonDraftFilesBesideText";
import { useAvalonHostAt } from "../state/useAvalonHost";
import { useAvalonOpenChat } from "../state/useAvalonOpenChat";
import type { AvalonRecordStream } from "@t3tools/client-runtime/avalon/engine/stream";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "../state/useAvalonWork";
import { cn } from "../../../lib/cn";
import {
  avalonLines,
  useAvalonTextGrows,
  useAvalonTextStacks,
} from "../components/avalonTextGrows";

/** What the previewer opens a comment's file from. */
export const engineNoteFile = (
  environmentId: EnvironmentId,
  file: AvalonAttachment,
): FilePreviewSource => ({
  kind:
    file.type === "image"
      ? "image"
      : file.mimeType.toLowerCase() === "application/pdf"
        ? "pdf"
        : "document",
  name: file.name,
  mimeType: file.mimeType,
  environmentId,
  resource: {
    _tag: "attachment",
    attachmentId: file.id,
    fileName: file.name,
    mimeType: file.mimeType,
  },
});

/** The box a comment is written in, with `@mentions` and attached files. */
export function EngineNoteBox(props: {
  readonly target: AvalonWorkTarget;
  readonly noteKey: string;
  readonly space: AvalonEngineCard;
  readonly notes: AvalonRecordStream["notes"];
}) {
  const grows = useAvalonTextGrows();
  const { notes, target, space } = props;
  const gt = useGT();
  const m = useMessages();
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  const { names } = useAvalonWorkDirectory(target, true);

  const draftKey = avalonComposerDraftKey(props.noteKey);
  const draft = useComposerDraft(draftKey);
  useAvalonDraftFilesBesideText(draftKey, draft);
  const loaded = useAtomValue(composerDraftsLoadedAtom);
  const serverConfig = useServerConfigs().get(target.environmentId) ?? null;
  const canCompose = online && notes.canPost && !space.paused;
  const attach = useComposerAttachmentActions({
    draftKey,
    serverConfig,
    locked: !loaded || !canCompose || notes.posting,
    inlineReferences: false,
  });

  const body = draft.text;
  const setBody = (value: string) => {
    if (notes.ownsDraft()) setComposerDraftText(draftKey, value);
  };
  const [uploading, setUploading] = useState(false);
  const [uploadProblem, setUploadProblem] = useState<string | null>(null);

  const targets = avalonNoteMentionTargets(notes.mentionable, names.me ?? null);
  const mention = avalonMentionQuery(body, body.length, targets);

  const unclear =
    mention === null
      ? avalonMentionUnclear(body, avalonNoteMentionNames(notes.mentionable), names.me ?? null, m)
      : null;

  const pickMention = (picked: AvalonMentionTarget) => {
    if (mention === null) return;
    const next = avalonApplyMention(body, mention.start, body.length, picked.insert);
    setBody(next.text);
  };

  const busy = !loaded || notes.posting || uploading;
  const hasContent = body.trim() !== "" || draft.attachments.length > 0;

  const submit = async () => {
    if (!canCompose || busy || !hasContent) return;
    const staged = draft.attachments;
    const unchanged = () => {
      const current = getComposerDraftSnapshot(draftKey);
      return notes.ownsDraft() && current.text === body && current.attachments === staged;
    };
    if (!unchanged()) return;
    setUploadProblem(null);
    let uploaded: ReadonlyArray<AvalonAttachment> = [];
    if (staged.length > 0) {
      setUploading(true);
      const operation = startComposerDraftOperation(draftKey);
      const prepared = await settlePromise(() =>
        Effect.runPromise(
          prepareTurnAttachments({
            environmentId: target.environmentId,
            attachments: staged,
            supportsImageUploads: true,
            uploadAttachment: (attachment) =>
              Effect.suspend(() =>
                unchanged()
                  ? uploadComposerAttachmentShared(target.environmentId, attachment)
                  : Effect.interrupt,
              ),
          }),
          { signal: operation.signal },
        ),
      ).finally(operation.finish);
      setUploading(false);
      if (!unchanged()) return;
      if (AsyncResult.isFailure(prepared)) {
        setUploadProblem(
          avalonAttachmentFailure(
            squashAtomCommandFailure(prepared),
            staged.map((attachment) => attachment.type),
          ).message,
        );
        return;
      }
      if (prepared.value.status !== "ready") {
        setUploadProblem(gt`Attachments did not finish uploading.`);
        return;
      }
      uploaded = prepared.value.attachments.flatMap((attachment): ReadonlyArray<AvalonAttachment> =>
        "dataUrl" in attachment
          ? []
          : [
              {
                type: attachment.type === "image" ? "image" : "file",
                id: attachment.id,
                name: attachment.name,
                mimeType: attachment.mimeType,
                sizeBytes: attachment.sizeBytes,
              },
            ],
      );
    }
    const saved = await notes.add(body, uploaded);
    if (saved !== null && unchanged()) clearComposerDraft(draftKey);
  };

  const errorLine = uploadProblem ?? notes.problem;

  return (
    <View className="gap-4">
      {errorLine === null ? null : <Notice tone="danger" message={errorLine} />}

      {space.paused ? (
        <Notice icon="pause" message={m(AVALON_ENGINE_NOTES_COPY.paused)} />
      ) : !online ? (
        <Notice message={m(AVALON_ENGINE_NOTES_COPY.offline)} />
      ) : notes.canPost ? (
        <ListSection>
          <View className="gap-3 px-4 py-3">
            <AvalonWorkTextField
              label={m(AVALON_ENGINE_NOTES_COPY.heading)}
              value={body}
              onChangeText={setBody}
              placeholder={
                targets.length > 0
                  ? m(AVALON_ENGINE_NOTES_COPY.placeholderMentions)
                  : m(AVALON_ENGINE_NOTES_COPY.placeholder)
              }
              maxLength={AVALON_ENGINE_NOTE_BODY_MAX}
              disabled={busy}
              multiline
            />
            {unclear === null ? null : (
              <Text
                textRole="caption"
                accessibilityLiveRegion="polite"
                className="text-foreground-muted"
              >
                {unclear}
              </Text>
            )}
            {mention !== null && mention.matches.length > 0 ? (
              <View className="flex-row flex-wrap gap-2">
                {mention.matches.map((targetItem) => (
                  <Chip
                    key={targetItem.key}
                    wrap={grows}
                    label={
                      targetItem.handle !== null
                        ? `${targetItem.name} (@${targetItem.handle})`
                        : targetItem.names > 1
                          ? `${targetItem.name} · ${avalonMentionSharedText(targetItem.names, m)}`
                          : targetItem.name
                    }
                    onPress={() => pickMention(targetItem)}
                  />
                ))}
              </View>
            ) : null}
            {draft.attachments.length > 0 ? (
              <View className="flex-row flex-wrap gap-2">
                {draft.attachments.map((attachment) => (
                  <Chip
                    key={attachment.id}
                    wrap={grows}
                    label={attachment.name}
                    selected
                    onPress={() => {
                      if (!busy) removeComposerDraftAttachment(draftKey, attachment.id);
                    }}
                  />
                ))}
              </View>
            ) : null}
            <View className="flex-row flex-wrap items-center gap-2">
              {serverConfig !== null ? (
                <>
                  <Button
                    tone="secondary"
                    icon="photo"
                    label={gt`Photo`}
                    disabled={busy}
                    onPress={() => void attach.onPickDraftMedia("library")}
                  />
                  <Button
                    tone="secondary"
                    icon="doc"
                    label={gt`File`}
                    disabled={busy}
                    onPress={() => void attach.onPickDraftFiles()}
                  />
                </>
              ) : null}
              <Button
                tone="primary"
                label={
                  notes.posting || uploading
                    ? m(AVALON_ENGINE_NOTES_COPY.sending)
                    : m(AVALON_ENGINE_NOTES_COPY.send)
                }
                disabled={busy || !hasContent}
                onPress={() => void submit()}
              />
            </View>
          </View>
        </ListSection>
      ) : null}
    </View>
  );
}

/** One comment, with the way to take it away for who may. */
export function EngineNoteRow(props: {
  readonly note: AvalonEngineRecordNote;
  readonly when: string;
  readonly canRemove: boolean;
  readonly onRemove: () => void;
  readonly onOpenFile: (file: AvalonAttachment) => void;
}) {
  const grows = useAvalonTextGrows();
  const stacks = useAvalonTextStacks();
  const { note, when } = props;
  const m = useMessages();

  if (note.removed) {
    return <ListRowLayout label={m(AVALON_ENGINE_NOTES_COPY.removed)} detail={when} disabled />;
  }

  const runs = avalonNoteBodyRuns(note);
  return (
    <View className="gap-2 px-4 py-3">
      <View className="flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1 flex-row items-center gap-2">
          <AvalonAvatar
            avatar={{
              kind: note.author.kind,
              seed: `${note.author.kind}:${note.author.id}`,
              name: note.author.name,
            }}
            size="small"
          />
          <View className={cn("min-w-0 shrink", !stacks && "flex-row items-center gap-2")}>
            <Text
              textRole="footnote"
              numberOfLines={avalonLines(1, grows)}
              className="min-w-0 shrink text-foreground"
            >
              {note.author.name}
            </Text>
            <Text textRole="caption" className="text-foreground-muted">
              {when}
            </Text>
          </View>
        </View>
        {props.canRemove ? (
          <IconButton
            icon="trash"
            accessibilityLabel={m(AVALON_ENGINE_NOTES_COPY.remove)}
            onPress={props.onRemove}
          />
        ) : null}
      </View>
      {note.body === "" ? null : (
        <Text textRole="body" className="text-foreground">
          {runs.map((run) => (
            <Text
              key={run.offset}
              textRole="body"
              className={run.mention ? "text-primary-text" : "text-foreground"}
            >
              {run.text}
            </Text>
          ))}
        </Text>
      )}
      {note.files.map((file) => (
        <ListRow
          key={file.id}
          label={file.name}
          leading={
            <SymbolView
              name={file.type === "image" ? "photo" : "doc"}
              size={16}
              tintColorClassName="accent-icon"
              type="monochrome"
            />
          }
          onPress={() => props.onOpenFile(file)}
        />
      ))}
    </View>
  );
}

/** Starts a chat about the record with an agent. */
export function EngineTalkSheet(props: {
  readonly onClose: () => void;
  readonly target: AvalonWorkTarget;
  readonly record: AvalonEngineRow;
  readonly space: AvalonEngineCard;
  readonly agents: ReadonlyArray<AvalonAskAgent>;
  readonly talking: boolean;
  readonly problem: string | null;
  readonly onTalk: (
    agentId: AvalonAskAgent["agentId"],
    message?: string,
  ) => Promise<{ readonly chatId: Parameters<ReturnType<typeof useAvalonOpenChat>>[2] } | null>;
}) {
  const grows = useAvalonTextGrows();
  const m = useMessages();
  const openChat = useAvalonOpenChat();
  const [picked, setPicked] = useState<AvalonAskAgent["agentId"] | null>(
    props.agents[0]?.agentId ?? null,
  );
  const [message, setMessage] = useState("");
  const discard = useAvalonSheetDiscard(message.trim() !== "");
  const selected =
    props.agents.find((agent) => agent.agentId === picked) ?? props.agents[0] ?? null;

  const start = async () => {
    if (selected === null || props.talking) return;
    const result = await props.onTalk(selected.agentId, message);
    if (result === null) return;
    props.onClose();
    openChat(props.target.environmentId, props.target.orgId, result.chatId);
  };

  return (
    <Sheet
      title={m(AVALON_ENGINE_NOTES_COPY.talk)}
      {...discard}
      onClose={props.onClose}
      dismissDisabled={props.talking}
    >
      <View className="gap-4 px-4 pb-6">
        <Text textRole="footnote" className="text-foreground-muted">
          {props.space.name} · {props.record.title}
        </Text>
        <AvalonWorkTextField
          label={m(AVALON_ENGINE_NOTES_COPY.talkPlaceholder)}
          value={message}
          onChangeText={setMessage}
          placeholder={m(AVALON_ENGINE_NOTES_COPY.talkPlaceholder)}
          maxLength={AVALON_ENGINE_NOTE_BODY_MAX}
          disabled={props.talking}
          multiline
          autoFocus
        />
        {props.agents.length > 1 ? (
          <View className="gap-2">
            <Text textRole="footnote" className="text-foreground-muted">
              {m(AVALON_ENGINE_NOTES_COPY.talkWho)}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {props.agents.map((agent) => (
                <Chip
                  key={agent.agentId}
                  wrap={grows}
                  label={agent.name}
                  selected={selected?.agentId === agent.agentId}
                  onPress={() => setPicked(agent.agentId)}
                />
              ))}
            </View>
          </View>
        ) : null}
        {props.problem === null ? null : <Notice tone="danger" message={props.problem} />}
        <Button
          tone="primary"
          label={m(AVALON_ENGINE_NOTES_COPY.talkSend)}
          disabled={selected === null || props.talking}
          onPress={() => void start()}
        />
      </View>
    </Sheet>
  );
}
