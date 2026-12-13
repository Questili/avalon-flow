// oxlint-disable effecttsgo/global-date -- Pure view helpers read host ISO times for render, outside an Effect runtime.
import type {
  KinAuthor,
  KinChatId,
  KinChatPinId,
  KinChatSummary,
  KinChatTaskRef,
  KinChatTaskState,
  KinPersonId,
  KinRecordKey,
  KinOrgId,
  KinWorkPrincipal,
  KinRecordState,
  KinTaskDiscussion,
  KinTaskDiscussionMember,
  KinWorkActor,
} from "@t3tools/contracts";
import { mFallback, msg, part, plural, select, type M } from "gt-i18n";

import { kinAskRecordDraft } from "./kinAskRecord.ts";
import { kinPinView, type KinPinView, type KinPinZones } from "./kinPins.ts";
import { formatKinTime, type KinAvatarView } from "./kinScreenState.ts";
import { kinWorkAvatar, kinWorkDueDays, kinWorkDueText, type KinWorkNames } from "./kinWork.ts";

export const kinTaskDiscussInput = (
  orgId: KinOrgId,
  key: KinRecordKey,
  personId?: KinPersonId,
) => ({ orgId, key, direct: personId === undefined ? {} : { personId } });

export type KinTaskChatContext = { readonly key: string; readonly title: string };

/** A direct chat may hold unrelated work. Never attach the task to an existing message or file. */
export function kinTaskDirectDraft(
  task: KinTaskChatContext,
  held: { readonly text: string; readonly attachments: number; readonly hasReference: boolean },
  resolve: M = mFallback,
) {
  if (held.text !== "" || held.attachments > 0 || held.hasReference)
    return {
      draft: null,
      notice: resolve(
        msg`Your draft is unchanged. You opened this chat about ${{ key: task.key }}: ${{ title: task.title }}.`,
      ),
    };
  return { draft: kinAskRecordDraft(task), notice: null };
}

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
  readonly owner?: KinWorkPrincipal;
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
  if (chatId === null && others.length === 0 && input.owner?._tag === "agent" && input.nameOf)
    others.push(input.nameOf(input.owner));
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
  /** Who holds it, by name; null from an older host. */
  readonly holder: string | null;
  /** The first unticked step's words; null with none, once closed, and from an older host. */
  readonly nextStep: string | null;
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
    holder: task.holderName ?? null,
    nextStep: closed ? null : (task.nextStep ?? null),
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

/** What a task's Discuss card and chat say, whole, on web and phone. */
export const KIN_TASK_DISCUSS_COPY = {
  dropped: msg`This task was dropped, so its chat is read only.`,
  join: msg`You're not in this chat yet. Opening it adds you.`,
  solo: msg`Only you are on this task. Pick who to talk it over with.`,
  notOpened: msg`The chat didn't open.`,
  noMessages: msg`No messages yet.`,
  /** Under the holder in a task chat's members, where Remove would be. */
  holderStays: msg`Holds this task, so stays in this chat. Hand the task over first.`,
};

/** "Start a chat with Priya and Daniel": who a task's chat would hold besides the reader. */
export function kinTaskDiscussStartText(
  names: ReadonlyArray<string>,
  resolve: M = mFallback,
): string {
  const [first, second] = names;
  if (first === undefined)
    return resolve(
      msg({ context: "row: start a task's chat, before anyone is named" })`Start a chat`,
    );
  if (second === undefined) return resolve(msg`Open a direct chat with ${{ first }}`);
  if (names.length === 2) return resolve(msg`Start a chat with ${{ first }} and ${{ second }}`);
  const count = names.length - 1;
  return resolve(
    msg`${plural(
      { count },
      {
        one: part`Start a chat with ${{ first }} and ${{ count }} other`,
        other: part`Start a chat with ${{ first }} and ${{ count }} others`,
      },
    )}`,
  );
}

/** Who a task's chat holds: "You and Priya", "You, Priya and Daniel"; without "You" when not in it. */
export function kinTaskDiscussMembersText(
  names: ReadonlyArray<string>,
  withYou: boolean,
  resolve: M = mFallback,
): string | null {
  const [first, second] = names;
  if (first === undefined) return withYou ? resolve(msg`Just you`) : null;
  const count = names.length - 1;
  if (withYou) {
    if (second === undefined) return resolve(msg`You and ${{ first }}`);
    if (names.length === 2) return resolve(msg`You, ${{ first }} and ${{ second }}`);
    return resolve(
      msg`${plural(
        { count },
        {
          one: part`You, ${{ first }} and ${{ count }} other`,
          other: part`You, ${{ first }} and ${{ count }} others`,
        },
      )}`,
    );
  }
  if (second === undefined) return first;
  if (names.length === 2) return resolve(msg`${{ first }} and ${{ second }}`);
  return resolve(
    msg`${plural(
      { count },
      {
        one: part`${{ first }} and ${{ count }} other`,
        other: part`${{ first }} and ${{ count }} others`,
      },
    )}`,
  );
}

/** Said before anyone is added to a task's chat: the host puts them on the task as well. */
export const kinTaskChatAddsText = (title: string, resolve: M = mFallback): string =>
  resolve(msg`Anyone you add is put on ${{ title }} too.`);

/** The pinned task's parts in words: state, due, steps, holder and the next step; null where absent. */
export function kinTaskPinWords(view: KinTaskPinView, resolve: M = mFallback) {
  return {
    state: resolve(
      msg`${select(
        { state: view.state },
        {
          open: "Not started",
          doing: "In progress",
          waiting: "Waiting",
          done: "Done",
          other: "Dropped",
        },
      )}`,
    ),
    due:
      view.due === null
        ? null
        : view.late
          ? resolve(msg`Late, due ${{ day: view.due }}`)
          : resolve(msg`Due ${{ day: view.due }}`),
    steps:
      view.steps === null
        ? null
        : resolve(msg`${{ done: view.steps.done }} of ${{ total: view.steps.total }} steps`),
    holder: view.holder,
    next: view.nextStep === null ? null : resolve(msg`Next: ${{ step: view.nextStep }}`),
  };
}
