import { useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { CommonActions, StackActions, useNavigation } from "@react-navigation/native";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  kinTaskChatsMatching,
  kinTaskRowDiscussion,
  type KinTaskDiscussCard,
} from "@t3tools/client-runtime/kin/kinTaskDiscuss";
import { kinAskRecordDraft } from "@t3tools/client-runtime/kin/kinAskRecord";
import { kinWorkAvatar, type KinWorkNames } from "@t3tools/client-runtime/kin/kinWork";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  KinAgentId,
  KinChatId,
  KinChatTaskRef,
  KinOrgId,
  KinPerson,
  KinPersonId,
  KinRecordKey,
  KinTaskDiscussion,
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
import { kinClient } from "../state/kinClient";
import { kinLinkPlace } from "../state/kinLinkStack";
import { useKinTaskChatsLive } from "../state/kinTaskChatLive";
import { useKinOpenAgentChat, useKinOpenChat } from "../state/useKinOpenChat";
import { KinAvatar } from "./KinAvatar";
import { KinUnreadPill } from "./KinUnreadPill";
import { useKinTaskDiscussWords } from "./kinTaskDiscussWords";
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
  const words = useKinTaskDiscussWords();
  const grows = useKinTextGrows();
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
  const m = useMessages();
  const { environmentId, orgId, itemKey } = props;
  const navigation = useNavigation();
  const words = useKinTaskDiscussWords();
  const discuss = useAtomCommand(kinClient.workDiscuss, { reportFailure: false });
  const openAgentChatAt = useKinOpenChat();
  const openAgentChat = useKinOpenAgentChat();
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
      Dialog.alert(
        kinFailureText(squashAtomCommandFailure(outcome), words.notOpened, undefined, m),
      );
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
    // The agent's chat opens with the task named in its box, made the first time.
    withAgent: async (title: string) => {
      if (solo === null) return;
      const draft = kinAskRecordDraft({ key: itemKey, title });
      setSolo(null);
      if (solo.agentChatId !== null)
        return openAgentChatAt(environmentId, orgId, solo.agentChatId, draft);
      if (solo.agentId === null) return;
      const problem = await openAgentChat(environmentId, orgId, solo.agentId, draft);
      if (problem !== null) Dialog.alert(problem);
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
  readonly onAgent: () => void;
  readonly onTeammate: (personId: KinPersonId) => void;
  readonly onClose: () => void;
}) {
  const words = useKinTaskDiscussWords();
  const bottomInset = useUnadjustedBottomInset();
  const { solo, names } = props;
  const teammates = (props.people ?? []).filter((person) => person.personId !== names.me);
  const agentName =
    solo.agentId === null ? null : (names.agents.get(solo.agentId) ?? words.yourAgent);
  return (
    <Sheet title={words.pickTitle} dismissDisabled={props.busy} onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 px-4 pt-2"
        contentContainerStyle={{ paddingBottom: 40 + bottomInset }}
      >
        {agentName === null || solo.agentId === null ? null : (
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
              onPress={props.onAgent}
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

const TASK_CHAT_HITS = 5;

/**
 * Task chats whose task's title holds the words typed into search. A done or dropped task's chat
 * shows only with "Include closed and archived", as its task does.
 */
export function useKinTaskChatHits(
  environmentId: EnvironmentId,
  orgId: KinOrgId,
  text: string,
  includeClosed: boolean,
) {
  const inbox = useAtomValue(kinClient.inbox({ environmentId, input: {} }));
  const chats = AsyncResult.isSuccess(inbox)
    ? inbox.value.value.chats.filter((chat) => chat.orgId === orgId)
    : [];
  return kinTaskChatsMatching(chats, text)
    .filter((chat) => includeClosed || kinTaskChatOpen(chat.task))
    .slice(0, TASK_CHAT_HITS);
}

export const kinTaskChatOpen = (task: KinChatTaskRef) =>
  task.state !== "done" && task.state !== "dropped" && task.closedAt === null;

/** The task chats search found, each opening its chat. */
export function KinTaskChatHits(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly hits: ReturnType<typeof useKinTaskChatHits>;
}) {
  const words = useKinTaskDiscussWords();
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
          onPress={() => {
            // The chat takes the search sheet's place, as a record found there does.
            const params = {
              environmentId: String(props.environmentId),
              orgId: String(props.orgId),
              chatId: String(chat.chatId),
            };
            const state = navigation.getState();
            if (state === undefined) return navigation.navigate("KinChat", params);
            const { keep } = kinLinkPlace(state.routes, { name: "KinChat", params });
            navigation.dispatch(
              CommonActions.reset({
                ...state,
                index: keep,
                routes: [...state.routes.slice(0, keep), { name: "KinChat", params }],
              }),
            );
          }}
        />
      ))}
    </ListSection>
  );
}

/**
 * What a task row shows of its chat: the unread pill (a quiet chat mark once read), which opens
 * the chat, and the newest unread line.
 */
export interface KinTaskRowChat {
  readonly unread: number;
  readonly preview: string | null;
  readonly label: string;
  readonly onOpen: () => void;
}

/**
 * A task row's chat, for every list of tasks (Tasks, a project's, a client's, a deal's, a
 * person's): live from the inbox, with no unread and no line once read, null with no chat. A row
 * that knows only its task's key finds its chat in the inbox, which has every chat the reader is in.
 */
export function useKinTaskRowChat(
  environmentId: EnvironmentId,
  orgId: KinOrgId | string,
): (taskKey: string, discussion?: KinTaskDiscussion) => KinTaskRowChat | null {
  const live = useKinTaskChatsLive(environmentId);
  const byKey = new Map([...live.values()].map((chat) => [chat.taskKey, chat]));
  const navigation = useNavigation();
  const words = useKinTaskDiscussWords();
  return (taskKey, discussion) => {
    const chat =
      discussion?.chatId == null ? byKey.get(taskKey) : live.get(String(discussion.chatId));
    const known =
      discussion ??
      (chat === undefined
        ? undefined
        : { chatId: chat.chatId, unread: chat.unread, lastMessage: null });
    const talk = kinTaskRowDiscussion(known, chat?.unread, chat);
    // The host puts `chatId` on every task row, member or not; unread is only counted for active
    // members, and the inbox only holds chats the reader is in.
    if (talk === null && chat === undefined) return null;
    const chatId = talk?.chatId ?? chat!.chatId;
    return {
      unread: talk?.unread ?? 0,
      preview: talk?.preview ?? null,
      label: talk === null ? `${words.taskChat}. ${words.openChat}` : words.unread(talk.unread),
      onOpen: () =>
        navigation.navigate("KinChat", {
          environmentId: String(environmentId),
          orgId: String(orgId),
          chatId: String(chatId),
        }),
    };
  };
}
