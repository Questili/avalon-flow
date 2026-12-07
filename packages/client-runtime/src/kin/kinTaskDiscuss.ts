// @effect-diagnostics globalDate:off - Pure view helpers read host ISO times for render, outside an Effect runtime.
import type {
  KinAuthor,
  KinChatId,
  KinChatPinId,
  KinChatSummary,
  KinChatTaskRef,
  KinChatTaskState,
  KinPersonId,
  KinRecordState,
  KinTaskDiscussion,
  KinTaskDiscussionMember,
  KinWorkActor,
} from "@t3tools/contracts";

import { kinPinView, type KinPinView, type KinPinZones } from "./kinPins.ts";
import { formatKinTime, type KinAvatarView } from "./kinScreenState.ts";
import { kinWorkAvatar, kinWorkDueDays, kinWorkDueText, type KinWorkNames } from "./kinWork.ts";

/** The reader's inbox row for a task's chat: its count and newest message run ahead of the task's. */
export type KinTaskChatLive = Pick<KinChatSummary, "unread" | "lastMessage" | "lastAuthorName">;

export interface KinTaskDiscussLast {
  readonly who: KinWorkActor;
  readonly author: string;
  readonly avatar: KinAvatarView | null;
  readonly at: string;
  /** "4:02 PM" today, else the day. */
  readonly when: string;
  /** One line. */
  readonly body: string;
  readonly attachment: string | null;
}

export interface KinTaskDiscussCard {
  /**
   * `chat`: the reader is in its chat, which opens straight away (its footer reads "You and …").
   * `join`: a chat they may see and are not in; opening asks the host, which adds them. `start`: no
   * chat yet. `solo`: only the reader is on it, so opening asks who to talk with.
   */
  readonly kind: "chat" | "join" | "start" | "solo";
  readonly chatId: KinChatId | null;
  /** Who is or would be in it besides the reader, by name; people first. Before a chat, people only. */
  readonly others: ReadonlyArray<string>;
  readonly last: KinTaskDiscussLast | null;
  /** New for the reader; 0 unless they are in the chat. */
  readonly unread: number;
  /** What the quiet line under it says: why it is read only, why opening adds you, or who to pick. */
  readonly note: "dropped" | "join" | "solo" | null;
}

const actorOf = (author: KinAuthor): KinWorkActor =>
  author._tag === "human"
    ? { _tag: "person", personId: author.personId }
    : author._tag === "agent"
      ? { _tag: "agent", agentId: author.agentId }
      : { _tag: "system" };

const oneLine = (body: string) => body.replace(/\s+/g, " ").trim();

/**
 * The newest message: the task's own, or the inbox row's when that is newer. `nameOf` names an
 * inbox author the row leaves unnamed (the reader, or an agent).
 */
function kinTaskDiscussLast(
  discussion: KinTaskDiscussion,
  live: KinTaskChatLive | null | undefined,
  /** Null where nobody reads the time (a row's preview). */
  now: Date | null,
  nameOf: ((who: KinWorkActor) => string) | undefined,
): KinTaskDiscussLast | null {
  const held = discussion.lastMessage;
  const message = live?.lastMessage ?? null;
  const newer =
    message !== null && (held === null || Date.parse(message.createdAt) > Date.parse(held.at));
  if (newer) {
    const who = actorOf(message.author);
    return {
      who,
      author: live?.lastAuthorName ?? nameOf?.(who) ?? "",
      avatar: who._tag === "system" ? null : kinWorkAvatar(who),
      at: message.createdAt,
      when: now === null ? "" : formatKinTime(new Date(message.createdAt), now),
      body: oneLine(message.body),
      attachment: message.attachments?.[0]?.name ?? null,
    };
  }
  if (held === null) return null;
  return {
    who: held.author,
    author: held.authorName,
    avatar: held.author._tag === "system" ? null : kinWorkAvatar(held.author),
    at: held.at,
    when: now === null ? "" : formatKinTime(new Date(held.at), now),
    body: oneLine(held.body),
    attachment: held.attachmentName ?? null,
  };
}

/**
 * The Discuss card on a task's page, from what the host says of its chat, kept live by the reader's
 * inbox row for it. Null where it has nothing to offer: an older host, a dropped task nobody
 * discussed, or a reader the host refuses.
 */
export function kinTaskDiscussCard(input: {
  readonly discussion: KinTaskDiscussion | undefined;
  readonly state: KinRecordState;
  readonly me: KinPersonId | null;
  /** The host takes `kin.work.discuss` from this reader. */
  readonly canDiscuss: boolean;
  readonly now: Date;
  readonly live?: KinTaskChatLive | null;
  readonly nameOf?: (who: KinWorkActor) => string;
}): KinTaskDiscussCard | null {
  const { discussion, me } = input;
  if (discussion === undefined) return null;
  const dropped = input.state === "dropped";
  const mine = (principal: KinTaskDiscussionMember["principal"]) =>
    principal._tag === "person" && principal.personId === me;
  const chatId = discussion.chatId;
  // Members come with one task's read; without them, who is on it is the host's to say on tap.
  const members = discussion.members;
  // A chat is made for people; an agent holding the task joins only when someone names it.
  const others = [
    ...(members ?? []).filter((one) => one.principal._tag === "person" && !mine(one.principal)),
    ...(chatId === null ? [] : (members ?? []).filter((one) => one.principal._tag === "agent")),
  ].map((one) => one.name);
  // The reader's inbox has a row only for chats they are in.
  const inChat =
    members === undefined ||
    (input.live !== undefined && input.live !== null) ||
    members.some((one) => mine(one.principal));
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
  return {
    kind,
    chatId,
    others,
    last:
      chatId === null ? null : kinTaskDiscussLast(discussion, input.live, input.now, input.nameOf),
    unread: kind === "chat" ? (input.live?.unread ?? discussion.unread) : 0,
    note: dropped ? "dropped" : kind === "join" || kind === "solo" ? kind : null,
  };
}

/**
 * A task row's chat, while it has unread messages for the reader: the count for its pill and the
 * newest message under the row ("Priya: Could the summary move up?"). Null once read.
 */
export function kinTaskRowDiscussion(
  discussion: KinTaskDiscussion | undefined,
  /** The inbox's live count for its chat, which runs ahead of the list's. */
  liveUnread: number | undefined,
  /** The inbox row itself, whose newest message runs ahead of the list's too. */
  live?: KinTaskChatLive | null,
): { readonly chatId: KinChatId; readonly unread: number; readonly preview: string | null } | null {
  if (discussion === undefined || discussion.chatId === null) return null;
  const unread = liveUnread ?? live?.unread ?? discussion.unread;
  if (unread === 0) return null;
  const last = kinTaskDiscussLast(discussion, live, null, undefined);
  const said = last === null ? "" : last.body || (last.attachment ?? "");
  const author = last?.author.split(/\s+/)[0] ?? "";
  return {
    chatId: discussion.chatId,
    unread,
    preview: said === "" ? null : author === "" ? said : `${author}: ${said}`,
  };
}

/** The task pinned on top of its chat: where it stands, when it is due, and its steps. */
export interface KinTaskPinView {
  readonly title: string;
  readonly state: KinChatTaskState;
  /** "Fri 18 Dec"; null with no date or once it is closed. */
  readonly due: string | null;
  readonly late: boolean;
  /** Null without steps, and once it is closed. */
  readonly steps: { readonly done: number; readonly total: number } | null;
  readonly closed: boolean;
}

export function kinTaskPinView(
  task: KinChatTaskRef,
  names: Pick<KinWorkNames, "zone" | "readerZone">,
  now: Date,
): KinTaskPinView {
  const closed = task.state === "done" || task.state === "dropped";
  const days = closed ? null : kinWorkDueDays(task, names, now);
  return {
    title: task.title,
    state: task.state,
    due: closed || task.dueAt === null ? null : kinWorkDueText(task, names, now),
    late: !closed && (task.late || (days !== null && days < 0)),
    steps: closed ? null : (task.steps ?? null),
    closed,
  };
}

/**
 * The task on top of its chat, read as a pinned task reads: "Due Fri · 1 of 2 steps", red when
 * late, quiet once done. `kinTaskPinView` says where it stands as well; prefer it.
 */
export const kinChatTaskView = (task: KinChatTaskRef, now: Date, names: KinPinZones): KinPinView =>
  kinPinView(
    // The pin's own fields (who pinned it, when) never reach its line.
    { _tag: "task", pinId: "" as KinChatPinId, pinnedAt: now.toISOString(), pinnedBy: "", ...task },
    now,
    names,
  );

/** A dropped task's chat stays to read; nobody writes in it. */
export const kinTaskChatReadOnly = (task: KinChatTaskRef | undefined) => task?.state === "dropped";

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
