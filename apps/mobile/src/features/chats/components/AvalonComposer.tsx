import { useAtomValue } from "@effect/atom-react";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentId,
  type AvalonAttachment,
  type AvalonChatId,
  type AvalonPresence,
} from "@t3tools/contracts";
import { useNavigation } from "@react-navigation/native";
import { AsyncResult } from "effect/reactivity";
import { avalonHaptics } from "../avalonHaptics";
import {
  avalonRestoredDraft,
  avalonSentWords,
  avalonUnsentChange,
  type AvalonSentWords,
} from "../state/avalonUnsentText";
import { useEffect, useImperativeHandle, useRef, useState, type Ref, type RefObject } from "react";
import { Platform, Text as SystemText, View } from "react-native";

import { ComposerAttachmentStrip } from "../../../components/ComposerAttachmentStrip";
import * as Dialog from "../../../components/ui/Dialog";
import { FilePreviewModal, type FilePreviewSource } from "../../../components/ui/FilePreviewModal";
import {
  VideoPreviewModal,
  type VideoPreviewSource,
} from "../../../components/ui/VideoPreviewModal";
import * as Effect from "effect/Effect";
import { prepareTurnAttachments } from "../../../lib/attachmentUpload";
import { uploadComposerAttachmentShared } from "../../../state/composer-attachment-uploads";
import {
  composerAttachmentUploadBlockReason,
  composerAttachmentUploadsAtom,
  composerAttachmentsStillUploading,
} from "../../../state/composer-attachment-uploads";
import { useServerConfigs } from "../../../state/entities";
import { avalonClient } from "../state/avalonClient";
import { useComposerAttachmentActions } from "../../../state/use-composer-attachment-actions";
import { ComposerAttachmentButton } from "../../threads/ComposerAttachmentButton";

import { ComposerEditor, type ComposerEditorSelection } from "../../../components/ComposerEditor";
import { AppText as Text } from "../../../components/ui/AppText";
import { useDeviceType } from "../../../native/native-layout-metrics";
import { useSidebarWorkspaceTabs } from "../../layout/workspace/useSystemWorkspaceTabBar";
import { useComposerTextRole } from "../../settings/appearance/useScaledTextRole";
import type { ComposerSendPresentation } from "../../threads/composerSendPresentation";
import { ComposerSurface } from "../../../components/ComposerSurface";
import { SendActionButton } from "../../threads/ThreadComposer";
import { ComposerActionButton } from "../../../components/ComposerToolbar";
import { IconButton } from "../../../components/ui/IconButton";
import { Menu } from "./AvalonMenu";
import { AVALON_ACTION_ICONS } from "./avalonMenus";
import { AVALON_CHAT_COPY } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { type AvalonStopState } from "@t3tools/client-runtime/avalon/avalonLive";
import {
  makeAvalonComposerHooks,
  type AvalonReplyTarget,
} from "@t3tools/client-runtime/avalon/react/useAvalonComposerState";
import {
  avalonStopDialogCopy,
  avalonStopDialogView,
} from "@t3tools/client-runtime/avalon/avalonStopDialog";
import { useGT, useMessages } from "gt-react-native";
import { AvalonStopSheet } from "./AvalonStopSheet";
import { useAvalonSendHoldNow } from "@t3tools/client-runtime/avalon/react/avalonSendHold";
import type { ComposerEditorHandle } from "../../../native/T3ComposerEditor.types";
import { appAtomRegistry } from "../../../state/atom-registry";
import {
  ComposerDictationButton,
  ComposerDictationError,
  VoiceWaveform,
} from "../../voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../../voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../../voice-input/voiceInputPresentation";
import {
  clearComposerDraftContent,
  getComposerDraftSnapshot,
  removeComposerDraftAttachment,
  setComposerDraftText,
  useComposerDraft,
} from "../../../state/use-composer-drafts";
import type { AvalonMentionTarget } from "@t3tools/client-runtime/avalon/avalonGroups";
import {
  avalonMentionUnclear,
  type AvalonMentionName,
} from "@t3tools/client-runtime/avalon/avalonMentions";
import {
  avalonDocAskPlaceholder,
  avalonDocSuggestStarter,
  avalonPendingRefAtom,
  avalonPendingRefKey,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import {
  AVALON_MESSAGE_MAX_LENGTH,
  AVALON_COMPOSER_COPY,
} from "@t3tools/client-runtime/avalon/avalonOutbox";
import {
  AVALON_WAITING_COPY,
  avalonWaitingRefusal,
  AVALON_WAITING_DEFAULT,
  type AvalonSendChoice,
} from "@t3tools/client-runtime/avalon/avalonWaiting";
import type { AvalonWaitingControls } from "@t3tools/client-runtime/avalon/react/avalonWaitingHooks";
import { avalonHookApp } from "../state/avalonHookApp";
import { AvalonComposerContextStrip } from "./AvalonComposerContextStrip";
import type { ActiveTurnComposerAction } from "@t3tools/client-runtime/state/composer-dispatch";
import { Chip } from "../../../components/ui/Chip";
import { avalonDraftKey } from "../state/avalonDraftKey";
import { useAvalonDraftFilesBesideText } from "../state/useAvalonDraftFilesBesideText";
import { deliverAvalonOutbox, avalonOutbox } from "../state/avalonOutboxDelivery";
import { sendAvalonDraft } from "../state/avalonSendDraft";
import { avalonAttachmentFailure } from "../state/avalonAttachmentFailure";
import { rememberDraftImage, sentImageHandoff } from "../../../lib/sentImageHandoff";
import { fitAvalonChatPhotos } from "../avalonChatPhotoFit";
import { avalonPickPhotosAtom } from "@t3tools/client-runtime/avalon/avalonDraft";
import { AVALON_CHAT_PHOTO_MAX_EDGE } from "@t3tools/client-runtime/avalon/avalonPhotoFit";

// The native editor has no intrinsic height: it grows with its text from one line to four.
// iOS reports at most four lines of content, so a taller cap would never turn scrolling on.
const EDITOR_MIN_HEIGHT = 36;
const EDITOR_MAX_LINES = 4;
const EDITOR_INSET = 6;

const lengthFormat = new Intl.NumberFormat();
const NO_MENTIONS: ReadonlyArray<AvalonMentionTarget> = [];
const { useAvalonComposerState } = makeAvalonComposerHooks(avalonHookApp, avalonOutbox);
// This composer sends through its own path (uploads, the Android field's leftovers); the shared
// state gives it the reply, the context bar, Stop's targets, `@` names and the queue.
const NOT_SENT_HERE = async () => false;

/** The space under the Send row while the keyboard is up, and the least it gets without one. */
export const AVALON_COMPOSER_GUTTER = 12;
/** The composer's height above `bottomInset` with one line and no hint, until it's measured. */
export const AVALON_COMPOSER_COLLAPSED_HEIGHT = 54;

const AVALON_SEND: Omit<ComposerSendPresentation, "label"> = {
  icon: "arrow.up",
  action: null,
  alternate: null,
  offersFollowUpChoice: false,
};

// T3's press-and-hold menu: its "steer" goes into the running turn now, its "queue" waits.
const CHOICE_ACTION = { now: "steer", wait: "queue" } as const satisfies Record<
  AvalonSendChoice,
  ActiveTurnComposerAction
>;
const AVALON_SEND_CHOICE: typeof AVALON_SEND = {
  ...AVALON_SEND,
  action: CHOICE_ACTION[AVALON_WAITING_DEFAULT],
  alternate: CHOICE_ACTION[AVALON_WAITING_DEFAULT === "now" ? "wait" : "now"],
  offersFollowUpChoice: true,
};
const AVALON_CHOICE_LABELS = {
  steer: { title: AVALON_WAITING_COPY.sendNow, subtitle: AVALON_WAITING_COPY.sendNowDetail },
  queue: { title: AVALON_WAITING_COPY.wait, subtitle: AVALON_WAITING_COPY.waitDetail },
};

/** How the feed writes into the composer; each call leaves the caret after what it wrote. */
export interface AvalonComposerHandle {
  /** Replaces the draft and focuses the editor. */
  readonly fill: (text: string) => void;
  /** Undo restores the original text without replacing a newer draft. */
  readonly restore: (body: string) => Promise<void>;
  /** Moves an unsent message back into the draft; false once it is already going out. */
  readonly edit: (clientMessageId: string) => Promise<boolean>;
  /** Answers this message with the next send; the bar over the box shows it, with a way out. */
  readonly reply: (target: AvalonReplyTarget) => void;
}

/**
 * The chat's text box. The draft lives in the shared composer drafts, so it survives a restart;
 * a send goes to the outbox, which shows it at once and delivers it when the host is reachable.
 * Attachments are the thread composer's: the same picker, strip, limits and upload queue. They
 * sit beside the text, not in it, since an Avalon message has no context chips.
 */
export function AvalonComposer({
  ref,
  ...props
}: {
  readonly orgId: string;
  readonly chatId: AvalonChatId;
  readonly environmentId: EnvironmentId;
  /** Who reads the message; null for a direct chat whose agent this phone can't name yet. */
  readonly recipient: string | null;
  /** The host is reachable: uploads need it, though text alone can wait in the outbox. */
  readonly connected: boolean;
  /** Space under the Send row: the bottom safe area, at least `AVALON_COMPOSER_GUTTER`. */
  readonly bottomInset: number;
  /** Called once the message is in the outbox, so the feed can show the end. */
  readonly onSend: () => void;
  /** Called as the box empties for a send, which starts the hold before Send can turn into Stop. */
  readonly onSending: () => void;
  /** When this person last sent in this chat, from any send path; null before any. */
  readonly sentAt: number | null;
  readonly onFocusChange?: (focused: boolean) => void;
  /** Owned by the feed, which writes into the composer through `ref`. */
  readonly editorRef: RefObject<ComposerEditorHandle | null>;
  readonly ref?: Ref<AvalonComposerHandle>;
  /** The group's people and agents, offered on `@`; an agent named answers. */
  readonly mentionable?: ReadonlyArray<AvalonMentionTarget>;
  /** Every name the host reads `@` against here, the viewer's own too. */
  readonly mentionNames?: ReadonlyArray<AvalonMentionName>;
  readonly viewerMemberId: string | null;
  readonly onlyWhenNamed?: boolean;
  /** What an empty composer's Stop can end; null where this person can stop nothing here. */
  readonly stop: {
    readonly presence: ReadonlyArray<AvalonPresence>;
    readonly mayStop: (agentId: string, presence?: AvalonPresence) => boolean;
    readonly stops: ReadonlyMap<string, AvalonStopState>;
    readonly agentNames: ReadonlyMap<string, string>;
    readonly onStop: (wakeupId: string) => void;
    /** Stops these and every agent still waiting to answer, in one go; null where unsupported. */
    readonly onStopAll: ((wakeupIds: ReadonlyArray<string>) => void) | null;
    /** A group's Stop asks first which agents, and says it never touches people. */
    readonly ask: boolean;
    /** The host refused a Stop asked here, or says this person may no longer stop agents here:
     * the sheet says who may in place of its choices. */
    readonly refused: boolean;
    readonly refusedByRule: boolean;
    readonly forgetRefused: () => void;
  } | null;
  /** A direct chat's queue: offered while its agent works, its rows shown while any wait. */
  readonly waiting: AvalonWaitingControls | null;
  /** Moves a waiting message to `to` (0 goes next); null where the order can't change here. */
  readonly onMoveWaiting: ((id: string, to: number) => void) | null;
}) {
  const draftKey = avalonDraftKey(props.environmentId, props.orgId, props.chatId);
  const draft = useComposerDraft(draftKey);
  useAvalonDraftFilesBesideText(draftKey, draft);
  const { editorRef } = props;
  const full = useAtomValue(avalonOutbox.fullAtom(props.environmentId));
  const pendingAtom = avalonPendingRefAtom(avalonPendingRefKey(props.environmentId, props.chatId));
  const pending = useAtomValue(pendingAtom);
  const [contentHeight, setContentHeight] = useState(0);
  const { lineHeight } = useComposerTextRole();
  // The thread composer's sizing: larger controls on iPad and with the sidebar's tab picker.
  const deviceType = useDeviceType();
  const largeControls = useSidebarWorkspaceTabs() === "picker" || deviceType === "pad";
  const maxContentHeight = lineHeight * EDITOR_MAX_LINES;
  const editorHeight = Math.max(
    EDITOR_MIN_HEIGHT,
    Math.ceil(Math.min(maxContentHeight, contentHeight)) + 2 * EDITOR_INSET,
  );
  const [selection, setSelection] = useState<ComposerEditorSelection>({ start: 0, end: 0 });
  // What the last send took from the box, until the field shows it gone: Android's field drops a
  // value set while it holds newer keys, so its next change may still start with the sent words.
  const sentPrefix = useRef<AvalonSentWords | null>(null);
  const shared = useAvalonComposerState({
    environmentId: props.environmentId,
    draft: {
      text: draft.text,
      read: () => getComposerDraftSnapshot(draftKey).text,
      write: (text) => {
        sentPrefix.current = null;
        setComposerDraftText(draftKey, text);
      },
    },
    pendingRefKey: avalonPendingRefKey(props.environmentId, props.chatId),
    mentionable: props.mentionable ?? NO_MENTIONS,
    files: { count: draft.attachments.length, blockReason: null, refusal: null },
    waiting: props.waiting,
    stop: props.stop,
    sentAt: props.sentAt,
    onSend: NOT_SENT_HERE,
  });
  const select = (next: ComposerEditorSelection) => {
    setSelection(next);
    shared.mention.setCaret(next.end);
  };
  // Text and caret land in one render, so the native editor never keeps a caret at 0.
  const write = (text: string, caret: number) => {
    // Words the app puts in the box are no field's leftover.
    sentPrefix.current = null;
    setComposerDraftText(draftKey, text);
    setSelection({ start: caret, end: caret });
    editorRef.current?.focus();
  };
  const restore = async (body: string) => {
    await editorRef.current?.flushPendingInput();
    write(avalonRestoredDraft(body, getComposerDraftSnapshot(draftKey).text), body.length);
  };
  useImperativeHandle(ref, () => ({
    reply: (target) => {
      shared.setReplyTo(target);
      editorRef.current?.focus();
    },
    fill: (text) => write(text, text.length),
    restore,
    edit: async (clientMessageId) => {
      const body = await avalonOutbox.discard(clientMessageId);
      if (body === null) return false;
      await restore(body);
      return true;
    },
  }));
  const gt = useGT();
  const messages = useMessages();
  // T3's dictation: it writes into this chat's draft at the cursor, as in the thread composer.
  const voice = useVoiceInputController({
    ownerKey: draftKey,
    label: props.recipient ?? gt`Avalon Flow chat`,
    readDraftMessage: () => getComposerDraftSnapshot(draftKey).text,
    selection,
    keepsInterruptedRecording: true,
    onChangeDraftMessage: (text) => setComposerDraftText(draftKey, text),
    onChangeSelection: setSelection,
  });
  const voicePresentation = resolveVoiceComposerPresentation(voice.state, messages);
  const showsDictation = voice.blocksSubmission;
  const recordingTime =
    voice.state.phase === "recording"
      ? `${Math.floor(voice.elapsedSeconds / 60)}:${String(voice.elapsedSeconds % 60).padStart(2, "0")}`
      : null;
  const controlSize = largeControls ? "large" : "regular";
  const navigation = useNavigation();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for the chat losing focus; nothing focuses the box on entry, so iOS gets no focus to restore
  useEffect(
    () => navigation.addListener("blur", () => editorRef.current?.blur()),
    [navigation, editorRef],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for the chat leaving the stack, which ends a doc change begun for it
  useEffect(
    () =>
      navigation.addListener("beforeRemove", () => {
        const held = appAtomRegistry.get(pendingAtom);
        if (held === null) return;
        appAtomRegistry.set(pendingAtom, null);
        if (getComposerDraftSnapshot(draftKey).text === avalonDocSuggestStarter(held.ref))
          setComposerDraftText(draftKey, "");
      }),
    [navigation, pendingAtom, draftKey],
  );
  const serverConfig = useServerConfigs().get(props.environmentId) ?? null;
  // Whoever may post in an Avalon chat may attach: the upload stays theirs alone until a send the
  // host checks against the chat claims it.
  const canAttach =
    useAtomValue(avalonClient.send.permissionAtom(props.environmentId)) && serverConfig !== null;
  const [sending, setSending] = useState(false);
  const sendQueue = useRef<Promise<unknown>>(Promise.resolve());
  // The text a wait was refused for, and why: said until the box changes.
  const [refused, setRefused] = useState<{ readonly text: string; readonly why: string } | null>(
    null,
  );
  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const [previewVideo, setPreviewVideo] = useState<VideoPreviewSource | null>(null);
  const attach = useComposerAttachmentActions({
    draftKey,
    serverConfig,
    locked: sending,
    inlineReferences: false,
    photoMaxEdge: AVALON_CHAT_PHOTO_MAX_EDGE,
  });
  const uploadStates = useAtomValue(composerAttachmentUploadsAtom);
  const hasAttachments = draft.attachments.length > 0;
  // Photos that can't go together even re-encoded: said until the set in the box changes.
  const [tooLarge, setTooLarge] = useState<{ readonly ids: string; readonly text: string } | null>(
    null,
  );
  const attachmentIds = draft.attachments.map((attachment) => attachment.id).join(",");
  const tooLargeText = tooLarge !== null && tooLarge.ids === attachmentIds ? tooLarge.text : null;
  // Money's Add › Bills opens this chat to pick its photos here.
  const pickPhotos = useAtomValue(avalonPickPhotosAtom(draftKey));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the system photo picker once, when a screen asked for it and attaching is possible
  useEffect(() => {
    if (!pickPhotos || !canAttach) return;
    appAtomRegistry.set(avalonPickPhotosAtom(draftKey), false);
    void attach.onPickDraftMedia("library");
  }, [pickPhotos, canAttach, draftKey, attach]);
  const uploading =
    hasAttachments &&
    composerAttachmentsStillUploading({
      environmentId: props.environmentId,
      attachments: draft.attachments,
      serverConfig,
      states: uploadStates,
    });
  const uploadBlock = composerAttachmentUploadBlockReason({
    environmentId: props.environmentId,
    attachments: draft.attachments,
    connected: props.connected,
    serverConfig,
    states: uploadStates,
  });
  const mention = selection.start === selection.end ? shared.mention.query : null;
  const unclear =
    mention === null
      ? avalonMentionUnclear(draft.text, props.mentionNames ?? [], props.viewerMemberId, messages)
      : null;
  const length = draft.text.trim().length;
  // Stop sits beside Send while anything here can be stopped, whatever is typed.
  const stopTargets = shared.stop;
  const now = useAvalonSendHoldNow(props.sentAt);
  const stopCopy = avalonStopDialogCopy(messages);
  // A group's Stop sheet: the runs it opened on, and whether it has stopped any yet.
  const [asking, setAsking] = useState<{
    readonly wakeupIds: ReadonlyArray<string>;
    readonly sent: boolean;
  } | null>(null);
  const stopView =
    props.stop === null || asking === null
      ? ({ kind: "none" } as const)
      : avalonStopDialogView({
          presence: props.stop.presence,
          asked: asking.wakeupIds,
          stops: props.stop.stops,
          now,
        });
  const stopRefusal =
    props.stop === null
      ? null
      : props.stop.refused || (asking !== null && props.stop.refusedByRule)
        ? stopCopy.cannotStopHere
        : null;
  // Once what it stopped has gone, the sheet has nothing left to say.
  if (asking !== null && asking.sent && stopView.kind === "none" && stopRefusal === null)
    setAsking(null);
  const tooLong = length > AVALON_MESSAGE_MAX_LENGTH;
  const canSend =
    (length > 0 || hasAttachments) &&
    !tooLong &&
    !full &&
    !voice.blocksSubmission &&
    !sending &&
    !uploading &&
    tooLargeText === null &&
    uploadBlock === null &&
    (!hasAttachments || props.connected);
  const hint = tooLong
    ? AVALON_COMPOSER_COPY.tooLong(
        lengthFormat.format(length),
        lengthFormat.format(AVALON_MESSAGE_MAX_LENGTH),
      )
    : full
      ? AVALON_COMPOSER_COPY.tooMany
      : tooLargeText !== null
        ? tooLargeText
        : uploadBlock !== null
          ? `${uploadBlock}.`
          : hasAttachments && !props.connected
            ? gt`Attachments send once you're connected again.`
            : refused?.text === draft.text
              ? refused.why
              : null;

  /** The uploads the host already holds for this draft, as the references a message carries. */
  const uploadedAttachments = async (
    attachments: ReturnType<typeof getComposerDraftSnapshot>["attachments"],
  ): Promise<ReadonlyArray<AvalonAttachment> | null> => {
    if (attachments.length === 0) return [];
    setSending(true);
    const fitted = await fitAvalonChatPhotos(attachments);
    if (fitted._tag === "tooLarge") {
      setSending(false);
      setTooLarge({ ids: attachments.map((one) => one.id).join(","), text: fitted.text });
      return null;
    }
    const prepared = await settlePromise(() =>
      Effect.runPromise(
        prepareTurnAttachments({
          environmentId: props.environmentId,
          attachments: fitted.attachments,
          supportsImageUploads: true,
          uploadAttachment: (attachment) =>
            uploadComposerAttachmentShared(props.environmentId, attachment),
        }),
      ),
    );
    setSending(false);
    if (AsyncResult.isFailure(prepared)) {
      const failure = avalonAttachmentFailure(
        squashAtomCommandFailure(prepared),
        attachments.map((attachment) => attachment.type),
      );
      Dialog.alert(failure.title, failure.message);
      return null;
    }
    if (prepared.value.status !== "ready") return null;
    const references = prepared.value.attachments.flatMap(
      (uploaded, index): Array<AvalonAttachment> => {
        if ("dataUrl" in uploaded) return [];
        const { id, name, mimeType, sizeBytes } = uploaded;
        // The pending bubble looks its picture up by the id it is sent with, not the draft's.
        const draftId = fitted.attachments[index]?.id;
        const local = draftId === undefined ? undefined : sentImageHandoff("", 0, draftId);
        if (local !== undefined) rememberDraftImage(id, local);
        return [{ type: uploaded.type, id, name, mimeType, sizeBytes }];
      },
    );
    return references.length === fitted.attachments.length ? references : null;
  };

  const send = async (choice: AvalonSendChoice = AVALON_WAITING_DEFAULT) => {
    if (sending || voice.blocksSubmission) return;
    await editorRef.current?.flushPendingInput();
    const snapshot = getComposerDraftSnapshot(draftKey);
    const body = snapshot.text.trim();
    if (body.length === 0 && snapshot.attachments.length === 0) return;
    if (body.length > AVALON_MESSAGE_MAX_LENGTH) return;
    if (choice === "wait" && props.waiting !== null && props.waiting.offered) {
      const onlyText = avalonWaitingRefusal(
        snapshot.attachments.length,
        appAtomRegistry.get(pendingAtom) !== null,
      );
      if (onlyText !== null) return setRefused({ text: snapshot.text, why: onlyText });
      // The same guard as Send: a second press while this one saves does nothing.
      setSending(true);
      const added = await props.waiting.add(body).finally(() => setSending(false));
      // Not saved on this phone: the text stays as typed, and the hint line says so.
      if (added === "notSaved")
        return setRefused({ text: snapshot.text, why: AVALON_WAITING_COPY.notKept });
      if (added === "added") {
        // Only once it is kept; anything typed meanwhile stays.
        const typed = getComposerDraftSnapshot(draftKey).text;
        if (typed === snapshot.text) clearComposerDraftContent(draftKey);
        else if (typed.startsWith(snapshot.text))
          setComposerDraftText(draftKey, typed.slice(snapshot.text.length));
        avalonHaptics.selection();
        return;
      }
    }
    const held = appAtomRegistry.get(pendingAtom);
    const reply = shared.replyTo;
    // Words alone go at once: the box empties in the tap that sent them, so a second tap finds it
    // empty, nothing typed next is locked out, and each send queues behind the one before.
    const wordsOnly = snapshot.attachments.length === 0;
    if (wordsOnly) {
      clearComposerDraftContent(draftKey);
      sentPrefix.current = avalonSentWords(snapshot.text);
      props.onSending();
    }
    const attachments = wordsOnly ? [] : await uploadedAttachments(snapshot.attachments);
    if (attachments === null) return;
    if (!wordsOnly) {
      props.onSending();
      setSending(true);
    }
    const enqueue = () =>
      sendAvalonDraft(
        draftKey,
        snapshot,
        () =>
          avalonOutbox.enqueue({
            environmentId: props.environmentId,
            chatId: props.chatId,
            body,
            attachments,
            ...(held === null ? {} : { refs: [held.ref] }),
            ...(reply === null ? {} : { replyTo: reply.messageId }),
          }),
        avalonOutbox.discard,
        wordsOnly,
      );
    const queued = sendQueue.current.then(enqueue);
    sendQueue.current = queued.catch(() => undefined);
    const outcome = await queued.finally(() => {
      if (!wordsOnly) setSending(false);
    });
    if (outcome !== "sent" && wordsOnly) {
      // Not sent: its words go back in the box, ahead of anything typed since.
      sentPrefix.current = null;
      const restored = avalonRestoredDraft(snapshot.text, getComposerDraftSnapshot(draftKey).text);
      setComposerDraftText(draftKey, restored);
    }
    if (outcome === "notSaved")
      return setRefused({ text: snapshot.text, why: AVALON_COMPOSER_COPY.notSaved });
    if (outcome === "refused") return;
    avalonHaptics.selection();
    if (appAtomRegistry.get(pendingAtom) === held) appAtomRegistry.set(pendingAtom, null);
    if (shared.replyTo === reply) shared.clearReplyTo();
    props.onSend();
    await deliverAvalonOutbox();
  };

  return (
    <View className="gap-1 px-3 pt-1.5" style={{ paddingBottom: props.bottomInset }}>
      {hint === null ? null : (
        <Text
          textRole="caption"
          accessibilityLiveRegion="polite"
          className="px-1 text-danger-foreground"
        >
          {hint}
        </Text>
      )}
      {unclear === null ? null : (
        <Text
          textRole="caption"
          accessibilityLiveRegion="polite"
          className="px-1 text-foreground-muted"
        >
          {unclear}
        </Text>
      )}
      {mention === null || showsDictation ? null : (
        <View
          accessibilityRole="menu"
          accessibilityLabel={AVALON_COMPOSER_COPY.agentsYouCanAsk}
          className="flex-row flex-wrap gap-2 px-1 pb-1"
        >
          {mention.matches.map((target) => (
            <Chip
              key={target.key}
              label={
                target.handle === null ? `@${target.name}` : `@${target.name} @${target.handle}`
              }
              accessibilityLabel={gt`Ask ${{ name: target.handle === null ? target.name : `${target.name} @${target.handle}` }}`}
              onPress={() => {
                const cursor = shared.mention.pick(target);
                if (cursor !== null) setSelection({ start: cursor, end: cursor });
              }}
            />
          ))}
        </View>
      )}
      <AvalonComposerContextStrip
        context={shared.context}
        onClearReply={shared.clearReplyTo}
        onClearRef={shared.clearPendingRef}
        queue={{ ...shared.queue, move: props.onMoveWaiting }}
      />
      <ComposerSurface
        animateLayout={false}
        style={{
          borderRadius: largeControls ? 31 : 27,
          borderCurve: "circular",
          overflow: "hidden",
          paddingVertical: largeControls ? 9 : 2,
        }}
      >
        <ComposerDictationError
          error={voice.state.phase === "error" ? voice.state.error : null}
          code={voice.state.errorCode}
          onDismiss={voice.cancel}
        />
        {hasAttachments ? (
          <View className="px-[14px] pb-1 pt-2.5">
            <ComposerAttachmentStrip
              environmentId={props.environmentId}
              attachments={draft.attachments}
              onRemove={(id) => {
                if (!sending) removeComposerDraftAttachment(draftKey, id);
              }}
              onPressPreview={setPreviewFile}
              onPressVideo={(attachment, sourceIdentifier) =>
                setPreviewVideo({ type: "local", attachment, sourceIdentifier })
              }
              onPressDocument={(attachment) =>
                navigation.navigate("ThreadAttachment", {
                  environmentId: String(props.environmentId),
                  attachmentId: attachment.id,
                  name: attachment.name,
                  mimeType: attachment.mimeType,
                  sizeBytes: String(attachment.sizeBytes),
                  draftKey,
                })
              }
            />
          </View>
        ) : null}
        <View className="flex-row items-end">
          {showsDictation ? (
            <IconButton
              accessibilityLabel={gt`Cancel dictation`}
              icon="xmark"
              onPress={voice.cancel}
            />
          ) : canAttach ? (
            <ComposerAttachmentButton
              size={controlSize}
              disabled={sending}
              supportsFiles
              onPickMedia={attach.onPickDraftMedia}
              onPickFiles={attach.onPickDraftFiles}
            />
          ) : null}
          {showsDictation ? (
            <View
              accessible
              accessibilityLabel={voicePresentation.statusLabel ?? undefined}
              accessibilityValue={recordingTime === null ? undefined : { text: recordingTime }}
              accessibilityLiveRegion={recordingTime === null ? "polite" : "none"}
              className="h-11 min-w-0 flex-1 flex-row items-center justify-center gap-2 px-1"
            >
              {recordingTime !== null ? (
                <>
                  <VoiceWaveform audioLevels={voice.audioLevels} />
                  <SystemText
                    className="text-xs text-foreground-muted tabular-nums"
                    numberOfLines={1}
                  >
                    {recordingTime}
                  </SystemText>
                </>
              ) : (
                <Text className="text-sm text-foreground-muted" numberOfLines={1}>
                  {voicePresentation.statusLabel}
                </Text>
              )}
            </View>
          ) : (
            <View className={`min-h-11 flex-1 justify-center py-1 ${canAttach ? "" : "pl-4"}`}>
              <ComposerEditor
                ref={editorRef}
                draftKey={draftKey}
                pasteContext={false}
                inlineTokens={false}
                multiline
                value={draft.text}
                placeholder={
                  pending !== null
                    ? avalonDocAskPlaceholder(pending)
                    : props.onlyWhenNamed
                      ? messages(AVALON_CHAT_COPY.nameAgent)
                      : props.recipient === null
                        ? gt`Message`
                        : gt`Message ${{ name: props.recipient }}`
                }
                readOnly={voice.freezesEditor || sending}
                selection={selection}
                onSelectionChange={select}
                onSubmit={() => void send()}
                onPasteImages={
                  canAttach ? (uris) => void attach.onNativePasteImages(uris) : undefined
                }
                onChangeText={(text) => {
                  const change = avalonUnsentChange(
                    text,
                    sentPrefix.current,
                    Platform.OS === "android",
                  );
                  sentPrefix.current = change.sent;
                  setComposerDraftText(draftKey, change.text);
                }}
                onFocus={() => props.onFocusChange?.(true)}
                onBlur={() => props.onFocusChange?.(false)}
                contentInsetVertical={EDITOR_INSET}
                singleLineCentered={
                  contentHeight <= Math.max(EDITOR_MIN_HEIGHT - 2 * EDITOR_INSET, lineHeight)
                }
                scrollEnabled={Platform.OS === "android" || contentHeight >= maxContentHeight}
                onContentSizeChange={(size) => setContentHeight(size.height)}
                style={{ height: editorHeight }}
              />
            </View>
          )}
          <ComposerDictationButton
            size={controlSize}
            state={voice.state}
            statusLabel={voicePresentation.statusLabel}
            isAvailable={voice.isAvailable}
            disabled={sending}
            onStart={voice.start}
            onStop={voice.stop}
            onCancel={voice.cancel}
          />
          {showsDictation || stopTargets === null || props.stop === null ? null : (
            <AvalonComposerStop
              size={controlSize}
              action={stopTargets}
              stop={props.stop}
              onAsk={
                props.stop.ask && stopTargets.several
                  ? () =>
                      setAsking({
                        wakeupIds: stopTargets.targets.map((target) => target.wakeupId),
                        sent: false,
                      })
                  : null
              }
            />
          )}
          {showsDictation ? null : (
            <SendActionButton
              size={controlSize}
              accessibilityLabel={hint ?? gt`Send`}
              presentation={{
                label: gt`Send`,
                ...(props.waiting?.offered === true && (length > 0 || hasAttachments)
                  ? AVALON_SEND_CHOICE
                  : AVALON_SEND),
              }}
              choiceLabels={AVALON_CHOICE_LABELS}
              disabled={!canSend}
              onSend={(followUp) =>
                void send(
                  followUp === undefined
                    ? AVALON_WAITING_DEFAULT
                    : followUp === CHOICE_ACTION.wait
                      ? "wait"
                      : "now",
                )
              }
            />
          )}
        </View>
      </ComposerSurface>
      <FilePreviewModal source={previewFile} onRequestClose={() => setPreviewFile(null)} />
      <VideoPreviewModal source={previewVideo} onRequestClose={() => setPreviewVideo(null)} />
      {props.stop === null || (asking === null && stopRefusal === null) ? null : (
        <AvalonStopSheet
          view={stopView}
          refused={stopRefusal}
          agentNames={props.stop.agentNames}
          onStop={(wakeupId) => {
            props.stop?.onStop(wakeupId);
            if (asking !== null) setAsking({ ...asking, sent: true });
          }}
          onStopAll={(wakeupIds) => {
            const stop = props.stop;
            if (stop === null) return;
            if (stop.onStopAll === null) for (const wakeupId of wakeupIds) stop.onStop(wakeupId);
            else stop.onStopAll(wakeupIds);
            if (asking !== null) setAsking({ ...asking, sent: true });
          }}
          onClose={() => {
            props.stop?.forgetRefused();
            setAsking(null);
          }}
        />
      )}
    </View>
  );
}

const NO_PRESS = () => {};

/**
 * The composer's Stop, the thread composer's red button: one agent stops at once, several open a
 * menu of each still running (and Stop all), so a second tap never stops another agent unasked.
 * While every run is stopping it greys out, so a second tap does nothing.
 */
function AvalonComposerStop(props: {
  readonly size: "regular" | "large";
  readonly action: NonNullable<ReturnType<typeof useAvalonComposerState>["stop"]>;
  readonly stop: NonNullable<Parameters<typeof AvalonComposer>[0]["stop"]>;
  /** Opens the group's Stop sheet instead; null where Stop stops at once. */
  readonly onAsk: (() => void) | null;
}) {
  const { targets } = props.action;
  const { stop } = props;
  const copy = avalonStopDialogCopy(useMessages());
  const name = (agentId: string) => stop.agentNames.get(agentId) ?? "the agent";
  const [only] = targets;
  if (props.action.stopping || only === undefined)
    return (
      <ComposerActionButton
        size={props.size}
        accessibilityLabel={copy.stopping}
        icon="stop.fill"
        disabled
        onPress={NO_PRESS}
      />
    );
  if (props.onAsk !== null)
    return (
      <ComposerActionButton
        size={props.size}
        accessibilityLabel={copy.stop}
        icon="stop.fill"
        variant="danger"
        onPress={props.onAsk}
      />
    );
  if (!props.action.several)
    return (
      <ComposerActionButton
        size={props.size}
        accessibilityLabel={
          stop.stops.get(only.wakeupId) === "failed"
            ? AVALON_CHAT_COPY.stopAgain
            : copy.stopAgent(name(only.agentId))
        }
        icon="stop.fill"
        variant="danger"
        onPress={() => stop.onStop(only.wakeupId)}
      />
    );
  return (
    <Menu
      accessible
      accessibilityLabel={copy.stop}
      accessibilityRole="button"
      actions={[
        ...targets.map((target) => ({
          id: target.wakeupId,
          title: copy.stopAgent(name(target.agentId)),
          image: AVALON_ACTION_ICONS.stop,
          attributes: { destructive: true },
        })),
        ...(targets.length > 1
          ? [
              {
                id: STOP_ALL,
                title: copy.stopAll,
                image: AVALON_ACTION_ICONS.stop,
                attributes: { destructive: true },
              },
            ]
          : []),
      ]}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === STOP_ALL && stop.onStopAll !== null)
          return stop.onStopAll(targets.map((target) => target.wakeupId));
        for (const target of targets)
          if (nativeEvent.event === STOP_ALL || nativeEvent.event === target.wakeupId)
            stop.onStop(target.wakeupId);
      }}
    >
      <ComposerActionButton
        size={props.size}
        accessibilityLabel={copy.stop}
        icon="stop.fill"
        variant="danger"
        onPress={NO_PRESS}
      />
    </Menu>
  );
}

const STOP_ALL = "stop-all";
