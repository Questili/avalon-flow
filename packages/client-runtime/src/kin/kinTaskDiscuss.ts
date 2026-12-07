// @effect-diagnostics globalDate:off - Pure view helpers read host ISO times for React render, outside an Effect runtime.
import type {
  KinAuthor,
  KinChatSummary,
  KinChatTaskRef,
  KinChatTaskState,
  KinTaskDiscussion,
  KinWorkActor,
} from "@t3tools/contracts";

import { kinWorkDueDays, kinWorkDueText, kinWorkName, type KinWorkNames } from "./kinWork.ts";

/** The newest message in a task's chat, as the task's Discuss card shows it. */
export interface KinTaskDiscussLast {
  readonly who: KinWorkActor;
  readonly at: string;
  readonly text: string;
  /** The first file's name, when it has one. */
  readonly file: string | null;
}

/**
 * A task's Discuss card. `chat` is whether one exists yet; `joined` is false only for a reader who
 * may see the task but is not in its chat (opening it adds them). `solo`: no chat and nobody on the
 * task but the reader, so Discuss offers their agent or a teammate instead of a one-person group.
 */
export interface KinTaskDiscussView {
  readonly chatId: KinTaskDiscussion["chatId"];
  readonly unread: number;
  readonly last: KinTaskDiscussLast | null;
  /** Everyone in it (or who would be) but the reader, people before agents. */
  readonly others: ReadonlyArray<string>;
  readonly joined: boolean;
  readonly solo: boolean;
}

const actorOf = (author: KinAuthor): KinWorkActor =>
  author._tag === "human"
    ? { _tag: "person", personId: author.personId }
    : author._tag === "agent"
      ? { _tag: "agent", agentId: author.agentId }
      : { _tag: "system" };

const firstLine = (body: string) => body.trim().split("\n", 1)[0]?.trim() ?? "";

/**
 * The card from the task's read, kept live by the chat's row in the reader's inbox: that row's
 * unread count and, when newer, its last message. A reader not in the chat has no row.
 */
export function kinTaskDiscussView(input: {
  readonly discussion: KinTaskDiscussion | undefined;
  readonly live: KinChatSummary | null;
  readonly names: Pick<KinWorkNames, "me">;
}): KinTaskDiscussView {
  const { discussion, live, names } = input;
  const members = discussion?.members ?? [];
  const isMe = (one: (typeof members)[number]) =>
    one.principal._tag === "person" && one.principal.personId === names.me;
  const others = [
    ...members.filter((one) => one.principal._tag === "person" && !isMe(one)),
    ...members.filter((one) => one.principal._tag === "agent"),
  ].map((one) => one.name);
  const chatId = discussion?.chatId ?? null;
  const held = discussion?.lastMessage ?? null;
  const fromHeld: KinTaskDiscussLast | null =
    held === null
      ? null
      : {
          who: held.author,
          at: held.at,
          text: firstLine(held.body),
          file: held.attachmentName ?? null,
        };
  const message = live?.lastMessage ?? null;
  const newer =
    message !== null &&
    (fromHeld === null || Date.parse(message.createdAt) > Date.parse(fromHeld.at));
  const last: KinTaskDiscussLast | null = newer
    ? {
        who: actorOf(message.author),
        at: message.createdAt,
        text: firstLine(message.body),
        file: message.attachments?.[0]?.name ?? null,
      }
    : fromHeld;
  return {
    chatId,
    unread: live?.unread ?? discussion?.unread ?? 0,
    last,
    others,
    joined: chatId === null || live !== null || members.some(isMe),
    solo: chatId === null && others.length === 0,
  };
}

/** Who wrote the card's last message: "You", a name, or Avalon Flow for the app's own lines. */
export const kinTaskDiscussWho = (who: KinWorkActor, names: KinWorkNames) =>
  who._tag === "system" ? "Avalon Flow" : kinWorkName(who, names);

/** The task pinned on top of its chat: where it stands, when it is due, and its steps. */
export interface KinTaskPinView {
  readonly title: string;
  readonly state: KinChatTaskState;
  /** "Fri 18 Dec"; null with no date or once it is closed. */
  readonly due: string | null;
  readonly late: boolean;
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
    steps: task.steps ?? null,
    closed,
  };
}

/** A dropped task's chat stays to read; nobody writes in it. */
export const kinTaskChatReadOnly = (task: KinChatTaskRef | undefined) => task?.state === "dropped";
