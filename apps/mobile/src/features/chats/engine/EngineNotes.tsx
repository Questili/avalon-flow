import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_ENGINE_NOTES_COPY,
  avalonNoteBodyRuns,
  avalonNoteMentionTargets,
  avalonRecordNoteDraftKey,
  makeAvalonEngineNotesHooks,
} from "@t3tools/client-runtime/avalon/engine/notes";
import {
  avalonAskAgents,
  type AvalonAskAgent,
} from "@t3tools/client-runtime/avalon/avalonAskRecord";
import {
  avalonApplyMention,
  avalonMentionQuery,
  avalonMentionSharedText,
  type AvalonMentionTarget,
} from "@t3tools/client-runtime/avalon/avalonGroups";
import { avalonMentionUnclear } from "@t3tools/client-runtime/avalon/avalonMentions";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  formatAvalonWhen,
  AVALON_ENGINE_NOTE_BODY_MAX,
  type EnvironmentId,
  type AvalonAttachment,
  type AvalonEngineCard,
  type AvalonEngineRecordNote,
  type AvalonEngineRow,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Chip } from "../../../components/ui/Chip";
import * as Dialog from "../../../components/ui/Dialog";
import { FilePreviewModal, type FilePreviewSource } from "../../../components/ui/FilePreviewModal";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { Sheet } from "../../../components/ui/Sheet";
import { prepareTurnAttachments } from "../../../lib/attachmentUpload";
import { uploadComposerAttachmentShared } from "../../../state/composer-attachment-uploads";
import { useServerConfigs } from "../../../state/entities";
import { useComposerAttachmentActions } from "../../../state/use-composer-attachment-actions";
import {
  clearComposerDraftContent,
  getComposerDraftSnapshot,
  removeComposerDraftAttachment,
  useComposerDraft,
} from "../../../state/use-composer-drafts";
import { AvalonAvatar } from "../components/AvalonAvatar";
import { AvalonLoadFailed } from "../components/AvalonLoadFailed";
import { AvalonWorkTextField } from "../components/AvalonWorkPieces";
import { avalonAttachmentFailure } from "../state/avalonAttachmentFailure";
import { avalonClient } from "../state/avalonClient";
import { avalonHookApp } from "../state/avalonHookApp";
import { useAvalonHostAt } from "../state/useAvalonHost";
import { useAvalonOpenChat } from "../state/useAvalonOpenChat";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "../state/useAvalonWork";
import { engineLocale } from "./enginePage";

const { useAvalonEngineNotes } = makeAvalonEngineNotesHooks(avalonHookApp);

const previewSourceFor = (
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

/** Comments with `@mentions`, attached files, and "Talk it through" on any Space record. */
export function EngineNotes(props: {
  readonly target: AvalonWorkTarget;
  readonly record: AvalonEngineRow;
  readonly space: AvalonEngineCard;
  readonly zone: string | null;
}) {
  const { target, record, space, zone } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = engineLocale(useLocale());
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  const { names } = useAvalonWorkDirectory(target, true);
  const notes = useAvalonEngineNotes(target, record.id);
  const leadsResult = useAtomValue(
    avalonClient.leads({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
  );
  const agents = avalonAskAgents(Option.getOrNull(AsyncResult.value(leadsResult)));

  const draftKey = avalonRecordNoteDraftKey(target.orgId, record.id);
  const draft = useComposerDraft(draftKey);
  const serverConfig = useServerConfigs().get(target.environmentId) ?? null;
  const canCompose = online && notes.canPost && !space.paused;
  const attach = useComposerAttachmentActions({
    draftKey,
    serverConfig,
    locked: !canCompose || notes.posting,
    inlineReferences: false,
  });

  const [body, setBody] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadProblem, setUploadProblem] = useState<string | null>(null);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const [talkOpen, setTalkOpen] = useState(false);

  const targets = avalonNoteMentionTargets(notes.mentionable, names.me ?? null);
  const mention = avalonMentionQuery(body, body.length, targets);

  const unclear = mention === null ? avalonMentionUnclear(body, targets, m) : null;

  const pickMention = (picked: AvalonMentionTarget) => {
    if (mention === null) return;
    const next = avalonApplyMention(body, mention.start, body.length, picked.insert);
    setBody(next.text);
  };

  const busy = notes.posting || uploading;
  const hasContent = body.trim() !== "" || draft.attachments.length > 0;

  const submit = async () => {
    if (!canCompose || busy || !hasContent) return;
    setUploadProblem(null);
    const staged = getComposerDraftSnapshot(draftKey).attachments;
    let uploaded: ReadonlyArray<AvalonAttachment> = [];
    if (staged.length > 0) {
      setUploading(true);
      const prepared = await settlePromise(() =>
        Effect.runPromise(
          prepareTurnAttachments({
            environmentId: target.environmentId,
            attachments: staged,
            supportsImageUploads: true,
            uploadAttachment: (attachment) =>
              uploadComposerAttachmentShared(target.environmentId, attachment),
          }),
        ),
      );
      setUploading(false);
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
    if (saved !== null) {
      setBody("");
      if (staged.length > 0) clearComposerDraftContent(draftKey, { deferAttachmentCleanup: true });
    }
  };

  const confirmRemove = (note: AvalonEngineRecordNote) => {
    Dialog.confirm({
      title: m(AVALON_ENGINE_NOTES_COPY.removeTitle),
      message: m(AVALON_ENGINE_NOTES_COPY.removeDetail),
      confirmText: m(AVALON_ENGINE_NOTES_COPY.remove),
      destructive: true,
      onConfirm: () => {
        void notes.remove(note.noteId);
      },
    });
  };

  const canTalk = notes.canTalk && agents.length > 0 && online;
  const isBare = notes.state._tag === "ready" && notes.notes.length === 0 && !notes.hasEarlier;
  const heading =
    notes.count > 0
      ? `${m(AVALON_ENGINE_NOTES_COPY.heading)} (${notes.count})`
      : m(AVALON_ENGINE_NOTES_COPY.heading);
  const errorLine = uploadProblem ?? notes.problem;

  return (
    <View className="gap-4">
      {canTalk ? (
        <ListSection>
          <ListActionRow
            icon="bubble.left"
            tone="accent"
            label={m(AVALON_ENGINE_NOTES_COPY.talk)}
            onPress={() => setTalkOpen(true)}
          />
        </ListSection>
      ) : null}

      {isBare ? null : (
        <ListSection title={heading}>
          {notes.state._tag === "loading" ? (
            <View
              className="items-center py-4"
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel={gt`Loading`}
            >
              <AppActivityIndicator />
            </View>
          ) : notes.state._tag === "failed" ? (
            <AvalonLoadFailed
              title={m(AVALON_ENGINE_NOTES_COPY.loadFailed)}
              cause={notes.state.cause}
              onRetry={notes.refresh}
            />
          ) : notes.state._tag === "gone" || notes.state._tag === "refused" ? null : (
            <>
              {notes.hasEarlier ? (
                <ListActionRow
                  tone="accent"
                  label={m(AVALON_ENGINE_NOTES_COPY.loadEarlier)}
                  loading={notes.loadingEarlier}
                  onPress={() => void notes.loadEarlier()}
                />
              ) : null}
              {notes.notes.map((note) => (
                <PhoneNoteRow
                  key={note.noteId}
                  note={note}
                  zone={zone}
                  locale={locale}
                  canRemove={
                    note.canRemove &&
                    notes.canRemove &&
                    online &&
                    !space.paused &&
                    notes.removingId === null
                  }
                  onRemove={() => confirmRemove(note)}
                  onOpenFile={(file) => setPreview(previewSourceFor(target.environmentId, file))}
                />
              ))}
            </>
          )}
        </ListSection>
      )}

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
                  busy ? m(AVALON_ENGINE_NOTES_COPY.sending) : m(AVALON_ENGINE_NOTES_COPY.send)
                }
                disabled={busy || !hasContent}
                onPress={() => void submit()}
              />
            </View>
          </View>
        </ListSection>
      ) : null}

      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />

      {talkOpen ? (
        <PhoneTalkSheet
          onClose={() => setTalkOpen(false)}
          target={target}
          record={record}
          space={space}
          agents={agents}
          talking={notes.talking}
          problem={notes.problem}
          onTalk={notes.talk}
        />
      ) : null}
    </View>
  );
}

function PhoneNoteRow(props: {
  readonly note: AvalonEngineRecordNote;
  readonly zone: string | null;
  readonly locale: string | undefined;
  readonly canRemove: boolean;
  readonly onRemove: () => void;
  readonly onOpenFile: (file: AvalonAttachment) => void;
}) {
  const { note } = props;
  const m = useMessages();
  const when = formatAvalonWhen(note.createdAt, "dateTime", {
    zone: props.zone ?? undefined,
    locale: props.locale,
  });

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
          <Text textRole="footnote" numberOfLines={1} className="min-w-0 shrink text-foreground">
            {note.author.name}
          </Text>
          <Text textRole="caption" className="text-foreground-muted">
            {when}
          </Text>
        </View>
        {props.canRemove ? (
          <Button
            tone="secondary"
            icon="trash"
            label={m(AVALON_ENGINE_NOTES_COPY.remove)}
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
              className={run.mention ? "text-primary" : "text-foreground"}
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

function PhoneTalkSheet(props: {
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
  const m = useMessages();
  const openChat = useAvalonOpenChat();
  const [picked, setPicked] = useState<AvalonAskAgent["agentId"] | null>(
    props.agents[0]?.agentId ?? null,
  );
  const [message, setMessage] = useState("");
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
