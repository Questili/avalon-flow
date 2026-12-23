import { useAtomValue } from "@effect/atom-react";
import { kinTaskChatsMatching } from "@t3tools/client-runtime/kin/kinTaskDiscuss";
import type { EnvironmentId, KinChatTaskRef, KinOrgId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { kinClient } from "../state/kinClient";
import { useKinWorkLink } from "../state/kinWorkLink";
import { KinResultRow, type KinResultReturn } from "./KinResultReturn";
import { useKinTaskDiscussWords } from "./kinTaskDiscussWords";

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
  const chats =
    AsyncResult.isSuccess(inbox) && inbox.value.live && inbox.value.access !== "ended"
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
  readonly place?: KinResultReturn;
}) {
  const words = useKinTaskDiscussWords();
  const open = useKinWorkLink();
  const { hits } = props;
  if (hits.length === 0) return null;
  return (
    <ListSection title={words.taskChats}>
      {hits.map((chat) => (
        <KinResultRow key={chat.chatId} id={`chat:${chat.chatId}`} place={props.place}>
          <ListRow
            icon="bubble.left.and.bubble.right"
            label={chat.task.title}
            {...(chat.unread === 0 ? {} : { detail: words.unread(chat.unread) })}
            onPress={() => {
              props.place?.remember(`chat:${chat.chatId}`);
              open("KinChat", {
                environmentId: String(props.environmentId),
                orgId: String(props.orgId),
                chatId: String(chat.chatId),
              });
            }}
          />
        </KinResultRow>
      ))}
    </ListSection>
  );
}
