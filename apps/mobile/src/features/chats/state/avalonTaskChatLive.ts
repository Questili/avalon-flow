import { useAtomValue } from "@effect/atom-react";
import type { AvalonTaskChatLive } from "@t3tools/client-runtime/avalon/avalonTaskDiscuss";
import type { EnvironmentId, AvalonChatSummary } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { avalonClient } from "./avalonClient";

export interface AvalonTaskChatRow extends AvalonTaskChatLive {
  readonly chatId: AvalonChatSummary["chatId"];
  /** The task's key, for lists whose rows know only that. */
  readonly taskKey: string;
}

export type AvalonTaskChatsLive = ReadonlyMap<string, AvalonTaskChatRow>;

const NONE: AvalonTaskChatsLive = new Map();

const same = (kept: AvalonTaskChatRow | undefined, chat: AvalonChatSummary) =>
  kept !== undefined &&
  kept.taskKey === chat.task?.key &&
  kept.unread === chat.unread &&
  kept.lastMessage === chat.lastMessage &&
  kept.lastAuthorName === chat.lastAuthorName;

/**
 * The reader's task chats by id, with their live count and newest message. The same map while no
 * task chat changed, so a list keyed on it doesn't redraw for another chat's news.
 */
export function avalonTaskChatsLive(
  kept: AvalonTaskChatsLive,
  chats: ReadonlyArray<AvalonChatSummary>,
): AvalonTaskChatsLive {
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

/** `avalonTaskChatsLive` from the inbox this phone already holds. */
export function useAvalonTaskChatsLive(environmentId: EnvironmentId): AvalonTaskChatsLive {
  const inbox = useAtomValue(avalonClient.inbox({ environmentId, input: {} }));
  const chats = AsyncResult.isSuccess(inbox) ? inbox.value.value.chats : [];
  const [kept, setKept] = useState(NONE);
  const next = avalonTaskChatsLive(kept, chats);
  if (next !== kept) setKept(next);
  return next;
}
