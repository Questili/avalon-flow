import type {
  KinChatId,
  KinChatPinId,
  KinChatTaskRef,
  KinPersonId,
  KinRecordState,
  KinTaskDiscussion,
  KinTaskDiscussionMember,
} from "@t3tools/contracts";

import { kinPinView, type KinPinView, type KinPinZones } from "./kinPins.ts";
import { formatKinTime, type KinAvatarView } from "./kinScreenState.ts";
import { kinWorkAvatar } from "./kinWork.ts";

export interface KinTaskDiscussCard {
  /**
   * `chat`: the reader is in its chat, which opens straight away. `join`: a chat they may see and
   * are not in; opening asks the host, which adds them. `start`: no chat yet. `solo`: only the
   * reader is on it, so opening asks who to talk with.
   */
  readonly kind: "chat" | "join" | "start" | "solo";
  readonly chatId: KinChatId | null;
  /** Who is or would be in it besides the reader, by name. */
  readonly others: ReadonlyArray<string>;
  readonly last: {
    readonly author: string;
    readonly avatar: KinAvatarView | null;
    readonly when: string;
    readonly body: string;
    readonly attachment: string | null;
  } | null;
  readonly unread: number;
  /** What the quiet line under it says: why it is read only, why opening adds you, or who to pick. */
  readonly note: "dropped" | "join" | "solo" | null;
}

/**
 * The Discuss card on a task's page, from what the host says of its chat. Null where it has
 * nothing to offer: an older host, a dropped task nobody discussed, or a reader the host refuses.
 */
export function kinTaskDiscussCard(input: {
  readonly discussion: KinTaskDiscussion | undefined;
  readonly state: KinRecordState;
  readonly me: KinPersonId | null;
  /** The host takes `kin.work.discuss` from this reader. */
  readonly canDiscuss: boolean;
  readonly now: Date;
}): KinTaskDiscussCard | null {
  const { discussion, me } = input;
  if (discussion === undefined) return null;
  const dropped = input.state === "dropped";
  const mine = (principal: KinTaskDiscussionMember["principal"]) =>
    principal._tag === "person" && principal.personId === me;
  const chatId = discussion.chatId;
  // A chat is made for people; an agent on the task joins only when someone names it.
  // Members come with one task's read; without them, who is on it is the host's to say on tap.
  const members = discussion.members;
  const others = (members ?? [])
    .filter((one) => !mine(one.principal) && (chatId !== null || one.principal._tag === "person"))
    .map((one) => one.name);
  const inChat = members === undefined || members.some((one) => mine(one.principal));
  if (chatId === null && (dropped || !input.canDiscuss)) return null;
  if (chatId !== null && !inChat && !input.canDiscuss) return null;
  const kind =
    chatId === null
      ? others.length === 0 && members !== undefined
        ? "solo"
        : "start"
      : inChat
        ? "chat"
        : "join";
  const last = discussion.lastMessage;
  return {
    kind,
    chatId,
    others,
    last:
      last === null
        ? null
        : {
            author: last.authorName,
            avatar: last.author._tag === "system" ? null : kinWorkAvatar(last.author),
            // @effect-diagnostics-next-line globalDate:off -- the shared clock label takes a Date.
            when: formatKinTime(new Date(last.at), input.now),
            body: last.body.replace(/\s+/g, " ").trim(),
            attachment: last.attachmentName ?? null,
          },
    unread: kind === "chat" ? discussion.unread : 0,
    note: dropped ? "dropped" : kind === "join" || kind === "solo" ? kind : null,
  };
}

/**
 * The task on top of its chat, read as a pinned task reads: "Due Fri · 1 of 2 steps", red when
 * late, quiet once done.
 */
export const kinChatTaskView = (task: KinChatTaskRef, now: Date, names: KinPinZones): KinPinView =>
  kinPinView(
    // The pin's own fields (who pinned it, when) never reach its line.
    { _tag: "task", pinId: "" as KinChatPinId, pinnedAt: now.toISOString(), pinnedBy: "", ...task },
    now,
    names,
  );

/** The task chats whose task's title holds what was typed, for search. */
export function kinTaskChatsMatching<C extends { readonly task?: KinChatTaskRef | undefined }>(
  chats: ReadonlyArray<C>,
  text: string,
): ReadonlyArray<C & { readonly task: KinChatTaskRef }> {
  const words = text.trim().toLocaleLowerCase();
  if (words === "") return [];
  return chats.filter(
    (chat): chat is C & { readonly task: KinChatTaskRef } =>
      chat.task !== undefined && chat.task.title.toLocaleLowerCase().includes(words),
  );
}

/**
 * A task row's chat, while it has unread messages for the reader: the count for its pill and the
 * newest message under the row ("Priya: Could the summary move up?"). Null once read.
 */
export function kinTaskRowDiscussion(
  discussion: KinTaskDiscussion | undefined,
  /** The inbox's live count for its chat, which runs ahead of the list's. */
  liveUnread: number | undefined,
): { readonly chatId: KinChatId; readonly unread: number; readonly preview: string | null } | null {
  if (discussion === undefined || discussion.chatId === null) return null;
  const unread = liveUnread ?? discussion.unread;
  if (unread === 0) return null;
  const last = discussion.lastMessage;
  const said =
    last === null ? "" : last.body.replace(/\s+/g, " ").trim() || (last.attachmentName ?? "");
  return {
    chatId: discussion.chatId,
    unread,
    preview: last === null || said === "" ? null : `${last.authorName.split(/\s+/)[0]}: ${said}`,
  };
}
