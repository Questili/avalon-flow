import { useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { AVALON_APP_COPY } from "@t3tools/client-runtime/avalon/avalonAppCopy";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  avalonTaskChatsMatching,
  avalonTaskDiscussInput,
  avalonTaskRowDiscussion,
  type AvalonTaskDiscussCard,
} from "@t3tools/client-runtime/avalon/avalonTaskDiscuss";
import type { AvalonAskAgent } from "@t3tools/client-runtime/avalon/avalonAskRecord";
import { avalonWorkAvatar, type AvalonWorkNames } from "@t3tools/client-runtime/avalon/avalonWork";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  AvalonAgentId,
  AvalonChatId,
  AvalonChatTaskRef,
  AvalonOrgId,
  AvalonPerson,
  AvalonPersonId,
  AvalonRecordKey,
  AvalonTaskDiscussion,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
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
import { useUnadjustedBottomInset } from "../../../components/ui/useBarInset";
import { useAtomCommand } from "../../../state/use-atom-command";
import { avalonClient } from "../state/avalonClient";
import { useAvalonOpenChat, useAvalonOpenAgentChat } from "../state/useAvalonOpenChat";
import { useAvalonWorkLink } from "../state/avalonWorkLink";
import { useAvalonTaskChatsLive } from "../state/avalonTaskChatLive";
import { AvalonResultRow, type AvalonResultReturn } from "./AvalonResultReturn";
import { AvalonAvatar } from "./AvalonAvatar";
import { AvalonUnreadPill } from "./AvalonUnreadPill";
import { useAvalonTaskDiscussWords } from "./avalonTaskDiscussWords";
import { avalonLines, useAvalonTextGrows } from "./avalonTextGrows";

/**
 * A task's Discuss card: its chat's newest message and what is unread, or who a chat would be
 * with. One tap opens the chat; nothing else here writes.
 */
export function AvalonTaskDiscussRow(props: {
  readonly card: AvalonTaskDiscussCard;
  readonly busy: boolean;
  readonly onOpen: () => void;
}) {
  const words = useAvalonTaskDiscussWords();
  const grows = useAvalonTextGrows();
  const { card } = props;
  const { last } = card;
  const lead =
    card.kind === "solo" || card.chatId === null ? words.start(card.others) : words.noMessages;
  const members = words.members(card.others, card.kind === "chat");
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
        <View
          className={
            last === null
              ? "min-h-14 flex-row items-center gap-3 px-4 py-3"
              : "min-h-14 flex-row items-start gap-3 px-4 py-3"
          }
        >
          {last?.avatar == null ? (
            <SymbolView
              name="bubble.left"
              size={18}
              tintColorClassName="accent-icon"
              type="monochrome"
            />
          ) : (
            <AvalonAvatar avatar={last.avatar} size="small" />
          )}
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
                    numberOfLines={avalonLines(1, grows)}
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
                    numberOfLines={avalonLines(2, grows)}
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
                numberOfLines={avalonLines(1, grows)}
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
            {card.unread > 0 ? <AvalonUnreadPill count={card.unread} /> : null}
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

export interface AvalonTaskDiscussSolo {
  readonly agentChatId: AvalonChatId | null;
  readonly agentId: AvalonAgentId | null;
}

/**
 * Opens a task's chat. One the reader is in opens at once; otherwise the host opens it (making
 * it on first use, adding the reader), or says the task has only them, and they pick who to talk
 * with. Opened from that very chat, it goes back to it, so Back never loops.
 */
export function useAvalonTaskDiscuss(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly itemKey: AvalonRecordKey;
  /** A chat was made or joined: the task's page reads its Discuss card again. */
  readonly onOpened: () => void;
}) {
  const m = useMessages();
  const { environmentId, orgId, itemKey } = props;
  const navigation = useNavigation();
  const words = useAvalonTaskDiscussWords();
  const openDirect = useAvalonOpenChat();
  const openAgent = useAvalonOpenAgentChat();
  const discuss = useAtomCommand(avalonClient.workDiscuss, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [solo, setSolo] = useState<AvalonTaskDiscussSolo | null>(null);
  const openChat = (chatId: AvalonChatId) => {
    const routes = navigation.getState()?.routes ?? [];
    const below = routes.at(-2);
    const params = below?.params as { readonly chatId?: string } | undefined;
    if (below?.name === "AvalonChat" && params?.chatId === chatId) return navigation.goBack();
    navigation.dispatch(
      StackActions.push("AvalonChat", { environmentId, orgId, chatId: String(chatId) }),
    );
  };
  const ask = async (withPersonId?: AvalonPersonId) => {
    if (busy) return;
    setBusy(true);
    const outcome = await discuss({
      environmentId,
      input: avalonTaskDiscussInput(orgId, itemKey, withPersonId),
    });
    setBusy(false);
    if (AsyncResult.isFailure(outcome)) {
      Dialog.alert(
        avalonFailureText(squashAtomCommandFailure(outcome), words.notOpened, undefined, m),
      );
      return;
    }
    const opened = outcome.value;
    if (opened._tag === "direct") {
      setSolo(null);
      return openDirect(environmentId, orgId, opened.chatId, opened.task);
    }
    if (withPersonId !== undefined) return Dialog.alert(AVALON_APP_COPY.hostOlder);
    if (opened._tag === "solo") {
      if (opened.task.holder?._tag === "agent") {
        if (opened.agentChatId !== null && opened.agentId === opened.task.holder.agentId)
          return openDirect(environmentId, orgId, opened.agentChatId, opened.task);
        const problem = await openAgent(
          environmentId,
          orgId,
          opened.task.holder.agentId,
          opened.task,
        );
        if (problem !== null) Dialog.alert(problem);
        return;
      }
      setSolo({ agentChatId: opened.agentChatId, agentId: opened.agentId });
      return;
    }
    setSolo(null);
    props.onOpened();
    openChat(opened.chat.chatId);
  };
  return {
    busy,
    solo,
    open: (card: AvalonTaskDiscussCard) =>
      card.kind === "chat" && card.chatId !== null ? openChat(card.chatId) : void ask(),
    withTeammate: (personId: AvalonPersonId) => void ask(personId),
    closePicker: () => setSolo(null),
  };
}

/** Each pick opens a separate direct chat, never a task group. */
export function AvalonTaskDiscussPicker(props: {
  readonly solo: AvalonTaskDiscussSolo;
  readonly people: ReadonlyArray<AvalonPerson> | null;
  readonly names: AvalonWorkNames;
  readonly busy: boolean;
  readonly agents: ReadonlyArray<AvalonAskAgent>;
  readonly onAgent: (agent: AvalonAskAgent) => void;
  readonly onTeammate: (personId: AvalonPersonId) => void;
  readonly onClose: () => void;
}) {
  const words = useAvalonTaskDiscussWords();
  const bottomInset = useUnadjustedBottomInset();
  const { solo, names } = props;
  const teammates = (props.people ?? []).filter((person) => person.personId !== names.me);
  // The host suggests one recent chat, not the full set of agents the reader may message.
  const agents = props.agents.filter((agent) => agent.agentId !== solo.agentId);
  if (solo.agentId !== null) {
    const listed = props.agents.find((agent) => agent.agentId === solo.agentId);
    agents.unshift({
      agentId: solo.agentId,
      chatId: solo.agentChatId ?? listed?.chatId ?? null,
      name: listed?.name ?? names.agents.get(solo.agentId) ?? words.yourAgent,
    });
  }
  return (
    <Sheet title={words.pickTitle} dismissDisabled={props.busy} onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 px-4 pt-2"
        contentContainerStyle={{ paddingBottom: 40 + bottomInset }}
      >
        <ListSection title={words.teammates}>
          {teammates.length === 0 ? (
            <ListRowLayout label={words.noTeammates} disabled />
          ) : (
            teammates.map((person) => (
              <ListRow
                key={person.personId}
                leading={
                  <AvalonAvatar
                    avatar={avalonWorkAvatar({ _tag: "person", personId: person.personId })}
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
        {agents.length === 0 ? null : (
          <ListSection title={words.directChat}>
            {agents.map((agent) => (
              <ListRow
                key={agent.agentId}
                leading={
                  <AvalonAvatar
                    avatar={avalonWorkAvatar({ _tag: "agent", agentId: agent.agentId })}
                    size="small"
                  />
                }
                label={agent.name}
                disabled={props.busy}
                onPress={() => {
                  props.onClose();
                  props.onAgent(agent);
                }}
              />
            ))}
          </ListSection>
        )}
      </ScrollView>
    </Sheet>
  );
}

const TASK_CHAT_HITS = 5;

/**
 * Task chats whose task's title holds the words typed into search. A done or dropped task's chat
 * shows only with "Include closed and archived", as its task does.
 */
export function useAvalonTaskChatHits(
  environmentId: EnvironmentId,
  orgId: AvalonOrgId,
  text: string,
  includeClosed: boolean,
) {
  const inbox = useAtomValue(avalonClient.inbox({ environmentId, input: {} }));
  const chats =
    AsyncResult.isSuccess(inbox) && inbox.value.live && inbox.value.access !== "ended"
      ? inbox.value.value.chats.filter((chat) => chat.orgId === orgId)
      : [];
  return avalonTaskChatsMatching(chats, text)
    .filter((chat) => includeClosed || avalonTaskChatOpen(chat.task))
    .slice(0, TASK_CHAT_HITS);
}

export const avalonTaskChatOpen = (task: AvalonChatTaskRef) =>
  task.state !== "done" && task.state !== "dropped" && task.closedAt === null;

/** The task chats search found, each opening its chat. */
export function AvalonTaskChatHits(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly hits: ReturnType<typeof useAvalonTaskChatHits>;
  readonly place?: AvalonResultReturn;
}) {
  const words = useAvalonTaskDiscussWords();
  const open = useAvalonWorkLink();
  const { hits } = props;
  if (hits.length === 0) return null;
  return (
    <ListSection title={words.taskChats}>
      {hits.map((chat) => (
        <AvalonResultRow key={chat.chatId} id={`chat:${chat.chatId}`} place={props.place}>
          <ListRow
            icon="bubble.left.and.bubble.right"
            label={chat.task.title}
            {...(chat.unread === 0 ? {} : { detail: words.unread(chat.unread) })}
            onPress={() => {
              props.place?.remember(`chat:${chat.chatId}`);
              open("AvalonChat", {
                environmentId: String(props.environmentId),
                orgId: String(props.orgId),
                chatId: String(chat.chatId),
              });
            }}
          />
        </AvalonResultRow>
      ))}
    </ListSection>
  );
}

/** The unread count and newest unread line on a task row. */
export interface AvalonTaskRowChat {
  readonly unread: number;
  readonly preview: string | null;
  readonly label: string;
  readonly onOpen: () => void;
}

/**
 * A task row's chat, for every list of tasks (Tasks, a project's, a client's, a deal's, a
 * person's): live from the inbox, null once read or with no chat. A row
 * that knows only its task's key finds its chat in the inbox, which has every chat the reader is in.
 */
export function useAvalonTaskRowChat(
  environmentId: EnvironmentId,
  orgId: AvalonOrgId | string,
): (taskKey: string, discussion?: AvalonTaskDiscussion) => AvalonTaskRowChat | null {
  const live = useAvalonTaskChatsLive(environmentId);
  const byKey = new Map([...live.values()].map((chat) => [chat.taskKey, chat]));
  const navigation = useNavigation();
  const words = useAvalonTaskDiscussWords();
  return (taskKey, discussion) => {
    const chat =
      discussion?.chatId == null ? byKey.get(taskKey) : live.get(String(discussion.chatId));
    const known =
      discussion ??
      (chat === undefined
        ? undefined
        : { chatId: chat.chatId, unread: chat.unread, lastMessage: null });
    const talk = avalonTaskRowDiscussion(known, chat?.unread, chat);
    if (talk === null) return null;
    return {
      unread: talk.unread,
      preview: talk.preview,
      label: words.unread(talk.unread),
      onOpen: () =>
        navigation.navigate("AvalonChat", {
          environmentId: String(environmentId),
          orgId: String(orgId),
          chatId: String(talk.chatId),
        }),
    };
  };
}
