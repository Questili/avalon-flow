import type { KinTaskChatLive } from "@t3tools/client-runtime/kin/kinTaskDiscuss";
import type { EnvironmentId, KinChatId, KinChatSummary } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom, AsyncResult } from "effect/reactivity";

import { kinClient } from "./kinClient";

// One pass over the inbox per update, for every task row and card on the page.
const taskChatsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): ReadonlyMap<KinChatId, KinChatSummary> => {
    const inbox = Option.getOrNull(
      AsyncResult.value(get(kinClient.inbox({ environmentId, input: {} }))),
    );
    const rows = new Map<KinChatId, KinChatSummary>();
    for (const chat of inbox?.value.chats ?? [])
      if (chat.task !== undefined) rows.set(chat.chatId, chat);
    return rows;
  }).pipe(Atom.withLabel(`kin:task-chats:${environmentId}`)),
);

const taskChatIdsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): ReadonlyMap<string, KinChatId> => {
    const ids = new Map<string, KinChatId>();
    for (const chat of get(taskChatsAtom(environmentId)).values())
      if (chat.task !== undefined) ids.set(chat.task.key, chat.chatId);
    return ids;
  }).pipe(Atom.withLabel(`kin:task-chat-ids:${environmentId}`)),
);

const kinTaskChatIdAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.family((taskKey: string) =>
    Atom.make((get): KinChatId | null => get(taskChatIdsAtom(environmentId)).get(taskKey) ?? null),
  ),
);

const noChatIdAtom = Atom.make<KinChatId | null>(null);

/**
 * The reader's chat about a task, found by the task's key in the inbox, for lists whose rows
 * don't carry it (a client's, a deal's, a task's sub-tasks). Null when they have none.
 */
export const kinTaskChatIdOf = (environmentId: EnvironmentId, taskKey: string | null) =>
  taskKey === null ? noChatIdAtom : kinTaskChatIdAtom(environmentId)(taskKey);

const sameLive = (a: KinTaskChatLive | null, b: KinTaskChatLive | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.unread === b.unread &&
    a.lastAuthorName === b.lastAuthorName &&
    a.lastMessage?.messageId === b.lastMessage?.messageId &&
    a.lastMessage?.body === b.lastMessage?.body);

const kinTaskChatLiveAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.family((chatId: KinChatId) =>
    Atom.make((get): KinTaskChatLive | null => {
      const row = get(taskChatsAtom(environmentId)).get(chatId);
      return row === undefined
        ? null
        : { unread: row.unread, lastMessage: row.lastMessage, lastAuthorName: row.lastAuthorName };
    }).pipe(Atom.withEquality(sameLive), Atom.withLabel(`kin:task-chat:${chatId}`)),
  ),
);

const noLiveAtom = Atom.make<KinTaskChatLive | null>(null);

/**
 * The reader's inbox row for one task chat, null when they have none. It changes only when that
 * chat's count or newest message does, so a busy inbox redraws no other task.
 */
export const kinTaskChatLive = (environmentId: EnvironmentId, chatId: KinChatId | null) =>
  chatId === null ? noLiveAtom : kinTaskChatLiveAtom(environmentId)(chatId);
