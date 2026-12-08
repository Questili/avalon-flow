import { useAtomValue } from "@effect/atom-react";
import type { KinTaskChatLive } from "@t3tools/client-runtime/kin/kinTaskDiscuss";
import type { EnvironmentId, KinChatSummary } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { kinClient } from "./kinClient";

export interface KinTaskChatRow extends KinTaskChatLive {
  readonly chatId: KinChatSummary["chatId"];
  /** The task's key, for lists whose rows know only that. */
  readonly taskKey: string;
}

export type KinTaskChatsLive = ReadonlyMap<string, KinTaskChatRow>;

const NONE: KinTaskChatsLive = new Map();

const same = (kept: KinTaskChatRow | undefined, chat: KinChatSummary) =>
  kept !== undefined &&
  kept.taskKey === chat.task?.key &&
  kept.unread === chat.unread &&
  kept.lastMessage === chat.lastMessage &&
  kept.lastAuthorName === chat.lastAuthorName;

/**
 * The reader's task chats by id, with their live count and newest message. The same map while no
 * task chat changed, so a list keyed on it doesn't redraw for another chat's news.
 */
export function kinTaskChatsLive(
  kept: KinTaskChatsLive,
  chats: ReadonlyArray<KinChatSummary>,
): KinTaskChatsLive {
  const tasks = chats.filter((chat) => chat.task !== undefined);
  if (tasks.length === kept.size && tasks.every((chat) => same(kept.get(chat.chatId), chat)))
    return kept;
  return new Map(
    tasks.map((chat) => [
      String(chat.chatId),
      {
        chatId: chat.chatId,
        taskKey: String(chat.task?.key ?? ""),
        unread: chat.unread,
        lastMessage: chat.lastMessage,
        lastAuthorName: chat.lastAuthorName,
      },
    ]),
  );
}

/** `kinTaskChatsLive` from the inbox this phone already holds. */
export function useKinTaskChatsLive(environmentId: EnvironmentId): KinTaskChatsLive {
  const inbox = useAtomValue(kinClient.inbox({ environmentId, input: {} }));
  const chats = AsyncResult.isSuccess(inbox) ? inbox.value.value.chats : [];
  const [kept, setKept] = useState(NONE);
  const next = kinTaskChatsLive(kept, chats);
  if (next !== kept) setKept(next);
  return next;
}
