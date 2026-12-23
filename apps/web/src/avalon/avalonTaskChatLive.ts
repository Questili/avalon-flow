import type { AvalonTaskChatLive } from "@t3tools/client-runtime/avalon/avalonTaskDiscuss";
import type { EnvironmentId, AvalonChatId, AvalonChatSummary } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom, AsyncResult } from "effect/reactivity";

import { avalonClient } from "./avalonClient";

// One pass over the inbox per update, for every task row and card on the page.
const taskChatsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): ReadonlyMap<AvalonChatId, AvalonChatSummary> => {
    const inbox = Option.getOrNull(
      AsyncResult.value(get(avalonClient.inbox({ environmentId, input: {} }))),
    );
    const rows = new Map<AvalonChatId, AvalonChatSummary>();
    for (const chat of inbox?.value.chats ?? [])
      if (chat.task !== undefined) rows.set(chat.chatId, chat);
    return rows;
  }).pipe(Atom.withLabel(`avalon:task-chats:${environmentId}`)),
);

const taskChatIdsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): ReadonlyMap<string, AvalonChatId> => {
    const ids = new Map<string, AvalonChatId>();
    for (const chat of get(taskChatsAtom(environmentId)).values())
      if (chat.task !== undefined) ids.set(chat.task.key, chat.chatId);
    return ids;
  }).pipe(Atom.withLabel(`avalon:task-chat-ids:${environmentId}`)),
);

const avalonTaskChatIdAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.family((taskKey: string) =>
    Atom.make(
      (get): AvalonChatId | null => get(taskChatIdsAtom(environmentId)).get(taskKey) ?? null,
    ),
  ),
);

const noChatIdAtom = Atom.make<AvalonChatId | null>(null);

/**
 * The reader's chat about a task, found by the task's key in the inbox, for lists whose rows
 * don't carry it (a client's, a deal's, a task's sub-tasks). Null when they have none.
 */
export const avalonTaskChatIdOf = (environmentId: EnvironmentId, taskKey: string | null) =>
  taskKey === null ? noChatIdAtom : avalonTaskChatIdAtom(environmentId)(taskKey);

const sameLive = (a: AvalonTaskChatLive | null, b: AvalonTaskChatLive | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.unread === b.unread &&
    a.lastAuthorName === b.lastAuthorName &&
    a.lastMessage?.messageId === b.lastMessage?.messageId &&
    a.lastMessage?.body === b.lastMessage?.body);

const avalonTaskChatLiveAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.family((chatId: AvalonChatId) =>
    Atom.make((get): AvalonTaskChatLive | null => {
      const row = get(taskChatsAtom(environmentId)).get(chatId);
      return row === undefined
        ? null
        : { unread: row.unread, lastMessage: row.lastMessage, lastAuthorName: row.lastAuthorName };
    }).pipe(Atom.withEquality(sameLive), Atom.withLabel(`avalon:task-chat:${chatId}`)),
  ),
);

const noLiveAtom = Atom.make<AvalonTaskChatLive | null>(null);

/**
 * The reader's inbox row for one task chat, null when they have none. It changes only when that
 * chat's count or newest message does, so a busy inbox redraws no other task.
 */
export const avalonTaskChatLive = (environmentId: EnvironmentId, chatId: AvalonChatId | null) =>
  chatId === null ? noLiveAtom : avalonTaskChatLiveAtom(environmentId)(chatId);
