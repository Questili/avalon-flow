import { selectAvalonInboxView } from "@t3tools/client-runtime/avalon/avalonInboxModel";
import {
  AVALON_FILE_SEND,
  avalonFileSendChats,
  avalonFileSendMaxBytes,
  avalonFileSendToChat,
  avalonFileSendTooLarge,
  type AvalonFileSendOpened,
  type AvalonFileSendOutcome,
} from "@t3tools/client-runtime/avalon/avalonFileSend";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import type { AvalonPinnableChat } from "@t3tools/client-runtime/avalon/avalonPins";
import { avalonDirectory } from "@t3tools/client-runtime/avalon/avalonScreenState";
import type { AvalonChatId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonFileItem } from "@t3tools/contracts/avalonFiles";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react-native";
import { use, useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { Sheet } from "../../../components/ui/Sheet";
import { SheetOpenContext } from "../../../components/ui/SheetOpenContext";
import { useUnadjustedBottomInset } from "../../../components/ui/useBarInset";
import type { DraftComposerAttachment } from "../../../lib/composerImages";
import { appAtomRegistry } from "../../../state/atom-registry";
import { useServerConfigs } from "../../../state/entities";
import { avalonSendChats, createAvalonChatSend } from "../state/avalonChatSend";
import { avalonClient } from "../state/avalonClient";
import { avalonDraftKey } from "../state/avalonDraftKey";
import { avalonStageInBox } from "../state/avalonStageInBox";
import {
  avalonFilesCannotOpen,
  avalonFilesChatFetch,
  avalonFilesChatOpen,
} from "../state/useAvalonFiles";
import { useAvalonHostAt } from "../state/useAvalonHost";
import { useAvalonOpenChat } from "../state/useAvalonOpenChat";
import { useAvalonRetry } from "../state/useAvalonReconnect";
import { AvalonAvatar } from "./AvalonAvatar";
import { AvalonLoadFailed } from "./AvalonLoadFailed";
import { AvalonWorkStaleNotice } from "./AvalonWorkPieces";
import { avalonLines, useAvalonTextGrows } from "./avalonTextGrows";

/**
 * Send to chat: the chats this person can post in; `send` puts a copy in the picked chat's box,
 * which then opens. It may ask one line first, answered here. Nothing is posted.
 */
export function AvalonSendToChatSheet(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  /** The file's name, under the title. */
  readonly subject: string;
  readonly send: (
    chat: AvalonPinnableChat,
    confirmed: boolean,
    confirmedCannotOpen: number | null | undefined,
    /** Ends when the sheet starts closing: nothing may be put in the chat's box after it. */
    signal: AbortSignal,
  ) => Promise<AvalonFileSendOutcome>;
  /** Once staged; the chat opens over this screen when unset. */
  readonly onSent?: (chatId: AvalonChatId) => void;
  /** Why no chat can take it, said in place of the list (a file over the chat's limit). */
  readonly refused?: string | null;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const bottomInset = useUnadjustedBottomInset();
  const { environmentId, orgId } = props;
  const host = useAvalonHostAt(environmentId);
  const inboxAtom = avalonClient.inbox({ environmentId, input: {} });
  const inboxResult = useAtomValue(inboxAtom);
  const { retry, reconnecting } = useAvalonRetry(environmentId);
  const openChat = useAvalonOpenChat();
  const [pending, setPending] = useState<AvalonChatId | null>(null);
  const [sending] = useState(createAvalonChatSend);
  // The chat it was put in: the sheet closes first, and the chat opens once it is gone.
  const [sentTo, setSentTo] = useState<AvalonChatId | null>(null);
  const grows = useAvalonTextGrows();
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState<{
    readonly chat: AvalonPinnableChat;
    readonly line: string;
    readonly cannotOpen: number | null;
  } | null>(null);

  const inbox = Option.getOrNull(AsyncResult.value(inboxResult))?.value ?? null;
  const chats =
    inbox === null
      ? null
      : avalonFileSendChats({
          orgId,
          inbox: selectAvalonInboxView(inbox),
          directory: avalonDirectory(host),
        });

  const said = problem ?? props.refused ?? null;
  const list = avalonSendChats(inboxResult, chats, avalonHostLink(host) === "offline");
  const refresh = () => retry(() => appAtomRegistry.refresh(inboxAtom));

  const pick = async (
    chat: AvalonPinnableChat,
    confirmed: boolean,
    confirmedCannotOpen?: number | null,
  ) => {
    if (sending.busy() || sentTo !== null) return;
    setPending(chat.chatId);
    setProblem(null);
    const outcome = await sending.run<AvalonFileSendOutcome>(
      (signal) => props.send(chat, confirmed, confirmedCannotOpen, signal),
      { _tag: "refused", message: m(AVALON_FILE_SEND.failed) },
    );
    if (outcome === null) return setPending(null);
    if (outcome._tag === "staged") return setSentTo(chat.chatId);
    setPending(null);
    if (outcome._tag === "confirm")
      return setAsking({ chat, line: outcome.line, cannotOpen: outcome.cannotOpen });
    setProblem(outcome.message);
  };

  const closed = () => {
    props.onClose();
    if (sentTo === null) return;
    if (props.onSent === undefined) openChat(environmentId, orgId, sentTo);
    else props.onSent(sentTo);
  };

  return (
    <Sheet title={m(AVALON_FILE_SEND.title)} open={sentTo === null} onClose={closed}>
      <EndWithSheet end={sending.end} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="px-5"
        contentContainerStyle={{ paddingBottom: 40 + bottomInset }}
      >
        <Text textRole="footnote" className="pb-3 text-foreground-muted">
          {props.subject} · {m(AVALON_FILE_SEND.detail)}
        </Text>
        {said === null ? null : (
          <View className="pb-3">
            <ErrorBanner message={said} />
          </View>
        )}
        {asking !== null ? (
          <View className="gap-3">
            <Text textRole="body" className="text-foreground">
              {asking.line}
            </Text>
            <Button
              label={m(AVALON_FILE_SEND.sendCopy)}
              loading={pending !== null}
              disabled={pending !== null}
              onPress={() => void pick(asking.chat, true, asking.cannotOpen)}
            />
            <Button
              tone="secondary"
              label={m(AVALON_FILE_SEND.back)}
              disabled={pending !== null}
              onPress={() => setAsking(null)}
            />
          </View>
        ) : props.refused != null ? null : list._tag === "failed" ? (
          <AvalonLoadFailed
            variant="sheet"
            title={m(AVALON_FILE_SEND.loadFailed)}
            cause={list.cause}
            onRetry={refresh}
            retrying={reconnecting || inboxResult.waiting}
          />
        ) : list._tag === "loading" ? (
          <View className="flex-row items-center gap-2 py-4">
            <AppActivityIndicator size="small" />
            <Text textRole="footnote" className="min-w-0 shrink text-foreground-muted">
              {m(AVALON_FILE_SEND.loadingChats)}
            </Text>
          </View>
        ) : list.chats.length === 0 && !list.stale ? (
          <Text textRole="body" className="py-2 text-foreground-muted">
            {m(AVALON_FILE_SEND.noChats)}
          </Text>
        ) : (
          <>
            {list.stale ? (
              <View className="pb-3">
                <AvalonWorkStaleNotice environmentId={environmentId} onRetry={refresh} />
              </View>
            ) : null}
            {list.chats.map((chat) => (
              <Pressable
                key={chat.chatId}
                accessibilityRole="button"
                disabled={pending !== null}
                onPress={() => void pick(chat, false)}
                className="min-h-11 flex-row items-center gap-3 border-b border-border py-3 active:opacity-70"
              >
                <AvalonAvatar avatar={chat.avatar} size="small" />
                <Text
                  textRole="body"
                  numberOfLines={avalonLines(1, grows)}
                  className="min-w-0 flex-1 text-foreground"
                >
                  {chat.title}
                </Text>
                {pending === chat.chatId ? <AppActivityIndicator size="small" /> : null}
              </Pressable>
            ))}
          </>
        )}
      </ScrollView>
    </Sheet>
  );
}

/** Ends the send under way when the sheet starts closing, before its animation, or is taken down. */
function EndWithSheet({ end }: { readonly end: () => void }) {
  const open = use(SheetOpenContext);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closing the sheet cancels its download
  useEffect(() => {
    if (!open) end();
    return end;
  }, [open, end]);
  return null;
}

/** Send to chat for one file in Files: a copy read with this phone's own session. */
export function AvalonFileSendSheet(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly item: AvalonFileItem;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const { environmentId, orgId, item } = props;
  const maxBytes = useAvalonFileSendMaxBytes(environmentId);
  return (
    <AvalonSendToChatSheet
      environmentId={environmentId}
      orgId={orgId}
      subject={item.name}
      refused={avalonFileSendTooLarge(item, maxBytes, m)}
      onClose={props.onClose}
      send={(chat, confirmed, confirmedCannotOpen, signal) =>
        avalonFileSendToChat<
          AvalonFileSendOpened & { readonly url: string },
          DraftComposerAttachment
        >({
          item,
          chat: chat.title,
          confirmed,
          ...(confirmedCannotOpen === undefined ? {} : { confirmedCannotOpen }),
          maxBytes,
          reach: () =>
            avalonFilesCannotOpen({ environmentId, orgId, chatId: chat.chatId, id: item.id }),
          open: () => avalonFilesChatOpen({ environmentId, orgId, id: item.id }),
          fetch: (opened) => avalonFilesChatFetch({ environmentId, opened, maxBytes, signal }),
          stage: (_opened, body) =>
            avalonStageInBox(
              avalonDraftKey(environmentId, orgId, chat.chatId),
              body,
              m(AVALON_FILE_SEND.full),
              signal,
            ),
          resolve: m,
        })
      }
    />
  );
}

/** The limit this host's message box reads (`avalonFileSendMaxBytes`), so the two never disagree. */
export function useAvalonFileSendMaxBytes(environmentId: EnvironmentId) {
  return avalonFileSendMaxBytes(
    useServerConfigs().get(environmentId)?.environment.capabilities.fileAttachments?.maxUploadBytes,
  );
}
