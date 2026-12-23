import { useAtomValue } from "@effect/atom-react";
import { avalonTaskChatsMatching } from "@t3tools/client-runtime/avalon/avalonTaskDiscuss";
import type { EnvironmentId, AvalonChatTaskRef, AvalonOrgId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { avalonClient } from "../state/avalonClient";
import { useAvalonWorkLink } from "../state/avalonWorkLink";
import { AvalonResultRow, type AvalonResultReturn } from "./AvalonResultReturn";
import { useAvalonTaskDiscussWords } from "./avalonTaskDiscussWords";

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
