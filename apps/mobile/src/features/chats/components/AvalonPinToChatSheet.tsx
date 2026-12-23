import { selectAvalonInboxView } from "@t3tools/client-runtime/avalon/avalonInboxModel";
import {
  AVALON_PINS_COPY,
  avalonPinFailureText,
  avalonPinnableChats,
  type AvalonPinnableChat,
} from "@t3tools/client-runtime/avalon/avalonPins";
import { avalonDirectory } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, AvalonChatId, AvalonOrgId, AvalonRecordKey } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { Sheet } from "../../../components/ui/Sheet";
import { avalonClient } from "../state/avalonClient";
import { useAvalonHostAt } from "../state/useAvalonHost";
import { useAvalonPinActions } from "../state/useAvalonPins";
import { AvalonAvatar } from "./AvalonAvatar";
import { useUnadjustedBottomInset } from "../../../components/ui/useBarInset";

/** Sheet listing the viewer's writable chats in chat-list order for pinning a record. */
export function AvalonPinToChatSheet(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly recordKey: AvalonRecordKey;
  readonly recordTitle: string;
  readonly onClose: () => void;
}) {
  const bottomInset = useUnadjustedBottomInset();
  const { environmentId, orgId, recordKey } = props;
  const host = useAvalonHostAt(environmentId);
  const inboxResult = useAtomValue(avalonClient.inbox({ environmentId, input: {} }));
  const actions = useAvalonPinActions({ environmentId, orgId });
  const [pendingChatId, setPendingChatId] = useState<AvalonChatId | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const inbox = Option.getOrNull(AsyncResult.value(inboxResult))?.value ?? null;
  const chats =
    inbox === null
      ? null
      : avalonPinnableChats({
          orgId,
          inbox: selectAvalonInboxView(inbox),
          directory: avalonDirectory(host),
        });

  const pick = async (chat: AvalonPinnableChat) => {
    if (pendingChatId !== null) return;
    setPendingChatId(chat.chatId);
    setProblem(null);
    const outcome = await actions.pin({ chatId: chat.chatId, key: recordKey });
    setPendingChatId(null);
    if (AsyncResult.isFailure(outcome)) {
      setProblem(avalonPinFailureText(squashAtomCommandFailure(outcome), "pin"));
      return;
    }
    props.onClose();
  };

  return (
    <Sheet
      title={AVALON_PINS_COPY.pinToChat}
      dismissDisabled={pendingChatId !== null}
      onClose={props.onClose}
    >
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="px-5"
        contentContainerStyle={{ paddingBottom: 40 + bottomInset }}
      >
        <Text textRole="footnote" className="pb-3 text-foreground-muted">
          {props.recordTitle}
        </Text>
        {problem === null ? null : (
          <View className="pb-3">
            <ErrorBanner message={problem} />
          </View>
        )}
        {chats === null ? (
          <View className="flex-row items-center gap-2 py-4">
            <AppActivityIndicator size="small" />
            <Text textRole="footnote" className="text-foreground-muted">
              {AVALON_PINS_COPY.loadingChats}
            </Text>
          </View>
        ) : chats.length === 0 ? (
          <Text textRole="body" className="py-2 text-foreground-muted">
            {AVALON_PINS_COPY.noChats}
          </Text>
        ) : (
          chats.map((chat) => (
            <Pressable
              key={chat.chatId}
              accessibilityRole="button"
              disabled={pendingChatId !== null}
              onPress={() => void pick(chat)}
              className="min-h-11 flex-row items-center gap-3 border-b border-border py-3 active:opacity-70"
            >
              <AvalonAvatar avatar={chat.avatar} size="small" />
              <Text textRole="body" numberOfLines={1} className="min-w-0 flex-1 text-foreground">
                {chat.title}
              </Text>
              {pendingChatId === chat.chatId ? <AppActivityIndicator size="small" /> : null}
            </Pressable>
          ))
        )}
      </ScrollView>
    </Sheet>
  );
}
