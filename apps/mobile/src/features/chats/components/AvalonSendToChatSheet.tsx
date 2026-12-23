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
import type { AvalonPinnableChat } from "@t3tools/client-runtime/avalon/avalonPins";
import { avalonDirectory } from "@t3tools/client-runtime/avalon/avalonScreenState";
import type { EnvironmentId, AvalonChatId, AvalonFileItem, AvalonOrgId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { Sheet } from "../../../components/ui/Sheet";
import { useUnadjustedBottomInset } from "../../../components/ui/useBarInset";
import type { DraftComposerAttachment } from "../../../lib/composerImages";
import { useServerConfigs } from "../../../state/entities";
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
import { AvalonAvatar } from "./AvalonAvatar";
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
    confirmedCannotOpen?: number | null,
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
  const inboxResult = useAtomValue(avalonClient.inbox({ environmentId, input: {} }));
  const openChat = useAvalonOpenChat();
  const [pending, setPending] = useState<AvalonChatId | null>(null);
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

  const pick = async (
    chat: AvalonPinnableChat,
    confirmed: boolean,
    confirmedCannotOpen?: number | null,
  ) => {
    if (pending !== null) return;
    setPending(chat.chatId);
    setProblem(null);
    const outcome = await props.send(chat, confirmed, confirmedCannotOpen);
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
    <Sheet
      title={m(AVALON_FILE_SEND.title)}
      open={sentTo === null}
      dismissDisabled={pending !== null}
      onClose={closed}
    >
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
        ) : props.refused != null ? null : chats === null ? (
          <View className="flex-row items-center gap-2 py-4">
            <AppActivityIndicator size="small" />
            <Text textRole="footnote" className="text-foreground-muted">
              {m(AVALON_FILE_SEND.loadingChats)}
            </Text>
          </View>
        ) : chats.length === 0 ? (
          <Text textRole="body" className="py-2 text-foreground-muted">
            {m(AVALON_FILE_SEND.noChats)}
          </Text>
        ) : (
          chats.map((chat) => (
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
          ))
        )}
      </ScrollView>
    </Sheet>
  );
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
      send={(chat, confirmed, confirmedCannotOpen) =>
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
          fetch: (opened) =>
            avalonFilesChatFetch({
              environmentId,
              opened,
              maxBytes,
              signal: new AbortController().signal,
            }),
          stage: (_opened, body) =>
            avalonStageInBox(
              avalonDraftKey(environmentId, orgId, chat.chatId),
              body,
              m(AVALON_FILE_SEND.full),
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
