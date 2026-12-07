import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  kinTaskChatsMatching,
  type KinTaskDiscussCard,
} from "@t3tools/client-runtime/kin/kinTaskDiscuss";
import { kinWorkAvatar, type KinWorkNames } from "@t3tools/client-runtime/kin/kinWork";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  KinAgentId,
  KinChatId,
  KinOrgId,
  KinPerson,
  KinPersonId,
  KinRecordKey,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { RowPressable } from "../../../components/ui/RowPressable";
import { Sheet } from "../../../components/ui/Sheet";
import { useAtomCommand } from "../../../state/use-atom-command";
import { kinClient } from "../state/kinClient";
import { KinAvatar } from "./KinAvatar";
import { KinUnreadPill } from "./KinUnreadPill";
import { kinTaskDiscussWords } from "./kinTaskDiscussWords";
import { kinLines, useKinTextGrows } from "./kinTextGrows";

/**
 * A task's Discuss card: its chat's newest message and what is unread, or who a chat would be
 * with. One tap opens the chat; nothing else here writes.
 */
export function KinTaskDiscussRow(props: {
  readonly card: KinTaskDiscussCard;
  readonly busy: boolean;
  readonly onOpen: () => void;
}) {
  const words = kinTaskDiscussWords(useGT());
  const grows = useKinTextGrows();
  const { card } = props;
  const { last } = card;
  const lead =
    card.kind === "solo" || card.chatId === null ? words.start(card.others) : words.noMessages;
  const members = card.others.length === 0 ? null : card.others.join(", ");
  const note = card.note === null ? null : words[card.note];
  const said = last === null ? lead : `${last.author}, ${last.when}: ${last.body}`;
  const label = [
    said,
    last?.attachment ?? null,
    card.unread > 0 ? words.unread(card.unread) : null,
    card.chatId === null ? null : members,
    note,
  ]
    .filter((part): part is string => part !== null && part !== "")
    // A message that ends its own sentence keeps its stop, so a question still reads as one.
    .map((part) => (/[.!?…]$/u.test(part) ? part : `${part}.`))
    .join(" ");
  return (
    <ListSection title={words.title}>
      <RowPressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={words.openChat}
        accessibilityState={{ busy: props.busy, disabled: props.busy }}
        disabled={props.busy}
        onPress={props.onOpen}
        className="bg-grouped-card"
      >
        <View className="min-h-14 flex-row items-start gap-3 px-4 py-3">
          <View className="min-h-6 w-7 items-center justify-center">
            {last?.avatar == null ? (
              <SymbolView
                name="bubble.left.and.bubble.right"
                size={20}
                tintColorClassName="accent-icon"
                type="monochrome"
              />
            ) : (
              <KinAvatar avatar={last.avatar} size="small" />
            )}
          </View>
          <View className="min-w-0 flex-1 gap-1">
            {last === null ? (
              <Text textRole="body" className="text-foreground">
                {lead}
              </Text>
            ) : (
              <>
                <View className={grows ? "gap-0.5" : "flex-row items-baseline gap-2"}>
                  <Text
                    textRole="footnote"
                    numberOfLines={kinLines(1, grows)}
                    className={
                      grows
                        ? "font-t3-medium text-foreground"
                        : "min-w-0 shrink font-t3-medium text-foreground"
                    }
                  >
                    {last.author}
                  </Text>
                  <Text textRole="caption" className="text-foreground-muted">
                    {last.when}
                  </Text>
                </View>
                {last.body === "" ? null : (
                  <Text
                    textRole="body"
                    numberOfLines={kinLines(2, grows)}
                    className={card.unread > 0 ? "text-foreground" : "text-foreground-muted"}
                  >
                    {last.body}
                  </Text>
                )}
                {last.attachment === null ? null : (
                  <View className="flex-row items-center gap-1.5">
                    <SymbolView
                      name="doc"
                      size={13}
                      tintColorClassName="accent-icon-muted"
                      type="monochrome"
                    />
                    <Text
                      textRole="footnote"
                      numberOfLines={1}
                      className="min-w-0 shrink text-foreground-muted"
                    >
                      {last.attachment}
                    </Text>
                  </View>
                )}
              </>
            )}
            {card.chatId === null || members === null ? null : (
              <Text
                textRole="footnote"
                numberOfLines={kinLines(1, grows)}
                className="text-foreground-muted"
              >
                {members}
              </Text>
            )}
            {note === null ? null : (
              <Text textRole="footnote" className="text-foreground-muted">
                {note}
              </Text>
            )}
          </View>
          <View className="min-h-6 flex-row items-center gap-2">
            {card.unread > 0 ? <KinUnreadPill count={card.unread} /> : null}
            {props.busy ? (
              <AppActivityIndicator />
            ) : (
              <SymbolView
                name="chevron.right"
                size={16}
                tintColorClassName="accent-chevron"
                type="monochrome"
                weight="semibold"
              />
            )}
          </View>
        </View>
      </RowPressable>
    </ListSection>
  );
}

export interface KinTaskDiscussSolo {
  readonly agentChatId: KinChatId | null;
  readonly agentId: KinAgentId | null;
}

/**
 * Opens a task's chat. One the reader is in opens at once; otherwise the host opens it (making
 * it on first use, adding the reader), or says the task has only them, and they pick who to talk
 * with. Opened from that very chat, it goes back to it, so Back never loops.
 */
export function useKinTaskDiscuss(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly itemKey: KinRecordKey;
  /** A chat was made or joined: the task's page reads its Discuss card again. */
  readonly onOpened: () => void;
}) {
  const { environmentId, orgId, itemKey } = props;
  const navigation = useNavigation();
  const words = kinTaskDiscussWords(useGT());
  const discuss = useAtomCommand(kinClient.workDiscuss, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [solo, setSolo] = useState<KinTaskDiscussSolo | null>(null);
  const openChat = (chatId: KinChatId) => {
    const routes = navigation.getState()?.routes ?? [];
    const below = routes.at(-2);
    const params = below?.params as { readonly chatId?: string } | undefined;
    if (below?.name === "KinChat" && params?.chatId === chatId) return navigation.goBack();
    navigation.dispatch(
      StackActions.push("KinChat", { environmentId, orgId, chatId: String(chatId) }),
    );
  };
  const ask = async (withPersonId?: KinPersonId) => {
    if (busy) return;
    setBusy(true);
    const outcome = await discuss({
      environmentId,
      input: { orgId, key: itemKey, ...(withPersonId === undefined ? {} : { withPersonId }) },
    });
    setBusy(false);
    if (AsyncResult.isFailure(outcome)) {
      Dialog.alert(kinFailureText(squashAtomCommandFailure(outcome), words.notOpened));
      return;
    }
    if (outcome.value._tag === "solo") {
      setSolo({ agentChatId: outcome.value.agentChatId, agentId: outcome.value.agentId });
      return;
    }
    setSolo(null);
    props.onOpened();
    openChat(outcome.value.chat.chatId);
  };
  return {
    busy,
    solo,
    open: (card: KinTaskDiscussCard) =>
      card.kind === "chat" && card.chatId !== null ? openChat(card.chatId) : void ask(),
    withTeammate: (personId: KinPersonId) => void ask(personId),
    withAgent: (chatId: KinChatId) => {
      setSolo(null);
      openChat(chatId);
    },
    closePicker: () => setSolo(null),
  };
}

/** Who to talk a one-person task over with: the reader's own agent, or a teammate. */
export function KinTaskDiscussPicker(props: {
  readonly solo: KinTaskDiscussSolo;
  readonly people: ReadonlyArray<KinPerson> | null;
  readonly names: KinWorkNames;
  readonly busy: boolean;
  readonly onAgent: (chatId: KinChatId) => void;
  readonly onTeammate: (personId: KinPersonId) => void;
  readonly onClose: () => void;
}) {
  const words = kinTaskDiscussWords(useGT());
  const { solo, names } = props;
  const teammates = (props.people ?? []).filter((person) => person.personId !== names.me);
  const agentChatId = solo.agentChatId;
  const agentName =
    solo.agentId === null ? null : (names.agents.get(solo.agentId) ?? words.yourAgent);
  return (
    <Sheet title={words.pickTitle} dismissDisabled={props.busy} onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 px-4 pt-2 pb-10"
      >
        {agentChatId === null || agentName === null || solo.agentId === null ? null : (
          <ListSection>
            <ListRow
              leading={
                <KinAvatar
                  avatar={kinWorkAvatar({ _tag: "agent", agentId: solo.agentId })}
                  size="small"
                />
              }
              label={agentName}
              description={words.yourAgent}
              disabled={props.busy}
              onPress={() => props.onAgent(agentChatId)}
            />
          </ListSection>
        )}
        <ListSection title={words.teammates}>
          {teammates.length === 0 ? (
            <ListRowLayout label={words.noTeammates} disabled />
          ) : (
            teammates.map((person) => (
              <ListRow
                key={person.personId}
                leading={
                  <KinAvatar
                    avatar={kinWorkAvatar({ _tag: "person", personId: person.personId })}
                    size="small"
                  />
                }
                label={person.displayName}
                disabled={props.busy}
                onPress={() => props.onTeammate(person.personId)}
              />
            ))
          )}
        </ListSection>
      </ScrollView>
    </Sheet>
  );
}

/** Live unread counts by chat, from the inbox this phone already holds. */
export function useKinChatUnread(environmentId: EnvironmentId): ReadonlyMap<string, number> {
  const inbox = useAtomValue(kinClient.inbox({ environmentId, input: {} }));
  const chats = AsyncResult.isSuccess(inbox) ? inbox.value.value.chats : [];
  return new Map(chats.map((chat) => [String(chat.chatId), chat.unread]));
}

const TASK_CHAT_HITS = 5;

/** Task chats whose task's title holds the words typed into search. */
export function useKinTaskChatHits(environmentId: EnvironmentId, orgId: KinOrgId, text: string) {
  const inbox = useAtomValue(kinClient.inbox({ environmentId, input: {} }));
  const chats = AsyncResult.isSuccess(inbox)
    ? inbox.value.value.chats.filter((chat) => chat.orgId === orgId)
    : [];
  return kinTaskChatsMatching(chats, text).slice(0, TASK_CHAT_HITS);
}

/** The task chats search found, each opening its chat. */
export function KinTaskChatHits(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly hits: ReturnType<typeof useKinTaskChatHits>;
}) {
  const words = kinTaskDiscussWords(useGT());
  const navigation = useNavigation();
  const { hits } = props;
  if (hits.length === 0) return null;
  return (
    <ListSection title={words.taskChats}>
      {hits.map((chat) => (
        <ListRow
          key={chat.chatId}
          icon="bubble.left.and.bubble.right"
          label={chat.task.title}
          {...(chat.unread === 0 ? {} : { detail: words.unread(chat.unread) })}
          onPress={() =>
            navigation.navigate("KinChat", {
              environmentId: String(props.environmentId),
              orgId: String(props.orgId),
              chatId: String(chat.chatId),
            })
          }
        />
      ))}
    </ListSection>
  );
}
