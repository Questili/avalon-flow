import {
  AvalonMessageId,
  type AvalonChatId,
  type AvalonRecordDetail,
  type AvalonRecordLink,
  type AvalonRecordRef,
} from "@t3tools/contracts";

import { avalonRecordName } from "./avalonLists.ts";
import type { AvalonNotificationDestination } from "./avalonNotificationDestination.ts";
import type { AvalonWorkLinkView } from "./avalonWork.ts";

type RecordKind = Extract<AvalonNotificationDestination, { readonly _tag: "record" }>["kind"];

const AVALON_LINKED_GROUPS = [
  "tasks",
  "projects",
  "client",
  "money",
  "docs",
  "chats",
  "people",
] as const;
export type AvalonLinkedGroupName = (typeof AVALON_LINKED_GROUPS)[number];

export const AVALON_LINKED = {
  group: {
    tasks: "Tasks",
    projects: "Projects",
    client: "Client",
    money: "Money",
    docs: "Files",
    chats: "Chats",
    people: "People",
  } satisfies Record<AvalonLinkedGroupName, string>,
  /** A message link the host gave no label. */
  message: "Where this came from",
  /** A message link into a chat this reader isn't in: told in words, not linked. */
  closedChat: (agent: string | null) =>
    agent === null ? "Where this came from: a chat" : `Where this came from: a chat with ${agent}`,
  more: (count: number) => `${count} more`,
  unlisted: (count: number) => `${count} more not shown`,
} as const;

export type AvalonLinkedKind = RecordKind | "contact" | "message";
/** One linked thing; `title` is null for a message the host gave no label, for the screen to word. */
export interface AvalonLinkedItem {
  readonly kind: AvalonLinkedKind;
  readonly key: string;
  /** An entry's issued number, shown beside a title that doesn't already say it. */
  readonly number: string | null;
  /** Never blank for a record: an untitled one falls back to its number, then its key. */
  readonly title: string | null;
  /** Null for a chat this reader may not open: the row is told, not tapped. */
  readonly open: AvalonNotificationDestination | null;
  /** A deleted doc: still linked, and opens to its Restore. */
  readonly deleted?: true;
}
export interface AvalonLinkedGroup {
  readonly group: AvalonLinkedGroupName;
  readonly items: ReadonlyArray<AvalonLinkedItem>;
  /** Past `items`, in this group. */
  readonly more: number;
}
export interface AvalonLinked {
  readonly groups: ReadonlyArray<AvalonLinkedGroup>;
  /** Entries linking here past the host's cap, in no group the host named. */
  readonly unlisted: number;
}

type KeyKind = Exclude<AvalonLinkedKind, "message">;
const KIND_BY_PREFIX: Readonly<Partial<Record<string, KeyKind>>> = {
  W: "task",
  M: "task",
  P: "project",
  C: "client",
  CT: "contact",
  D: "doc",
};
const GROUP_OF: Readonly<Record<AvalonLinkedKind, AvalonLinkedGroupName>> = {
  task: "tasks",
  project: "projects",
  client: "client",
  entry: "money",
  doc: "docs",
  message: "chats",
  contact: "people",
};

/** What a key is, by its prefix; any other list's (INV, QT, a defined list's own) is an entry. */
const avalonLinkedKindOf = (key: string): KeyKind =>
  KIND_BY_PREFIX[key.slice(0, key.indexOf("-"))] ?? "entry";

const recordItem = (
  ref: Pick<AvalonRecordRef, "key" | "title">,
  number?: string,
  deleted?: true,
): AvalonLinkedItem => {
  const kind = avalonLinkedKindOf(ref.key);
  const issued = number?.trim() || null;
  const title = ref.title.trim() || avalonRecordName(ref.key, issued);
  return {
    ...(deleted === true ? { deleted } : {}),
    kind,
    key: ref.key,
    number: issued !== null && title.includes(issued) ? null : issued,
    title,
    // A contact has no screen of its own; chat's key links open it as an entry too.
    open: { _tag: "record", chatId: null, key: ref.key, kind: kind === "contact" ? "entry" : kind },
  };
};

const messageItem = (link: AvalonRecordLink, chatId: AvalonChatId): AvalonLinkedItem => ({
  kind: "message",
  key: link.target,
  number: null,
  title: link.label,
  open: { _tag: "chat", chatId, messageId: AvalonMessageId.make(link.target) },
});

/**
 * A record's or doc's links both ways, grouped Tasks · Projects · Client · Money · Files · Chats ·
 * People, each at most `limit` with how many more. Workers, pull requests, web addresses and memory
 * are no linked record, so they are left to the screen.
 */
export function avalonLinked(
  detail: Pick<AvalonRecordDetail, "key" | "links"> &
    Partial<
      Pick<AvalonRecordDetail, "project" | "party" | "milestone" | "linkedFrom" | "linkedFromMore">
    >,
  limit = 5,
  options: {
    /** Groups opened past `limit` in place: the detail already holds the rest. */
    readonly expanded?: ReadonlySet<AvalonLinkedGroupName>;
    /** The screen shows its client, project and milestone already; a real link to one still lists. */
    readonly parentsShown?: boolean;
  } = {},
): AvalonLinked {
  const { expanded = new Set(), parentsShown = false } = options;
  const seen = new Set([detail.key]);
  const items: Array<AvalonLinkedItem> = [];
  const add = (item: AvalonLinkedItem) => {
    if (seen.has(item.key)) return;
    seen.add(item.key);
    items.push(item);
  };
  if (!parentsShown)
    for (const ref of [detail.party, detail.project, detail.milestone])
      if (ref !== undefined) add(recordItem(ref));
  for (const link of [...detail.links, ...(detail.linkedFrom ?? [])]) {
    if (link.kind === "record" && link.record !== undefined)
      add(recordItem(link.record, link.number, link.deleted));
    if (link.kind === "message" && link.chatId !== null) add(messageItem(link, link.chatId));
    else if (link.kind === "message" && link.closedChat !== undefined)
      add({
        kind: "message",
        key: link.target,
        number: null,
        title: AVALON_LINKED.closedChat(link.closedChat.agent),
        open: null,
      });
  }
  const groups = AVALON_LINKED_GROUPS.flatMap((group): ReadonlyArray<AvalonLinkedGroup> => {
    const all = items.filter((item) => GROUP_OF[item.kind] === group);
    const shown = expanded.has(group) ? all : all.slice(0, limit);
    return all.length === 0 ? [] : [{ group, items: shown, more: all.length - shown.length }];
  });
  return { groups, unlisted: detail.linkedFromMore ?? 0 };
}

/** The own links `avalonLinked` leaves to the screen: pull requests, workers, notes, web pages, unseen records. */
export const avalonLinkedRest = (links: ReadonlyArray<AvalonWorkLinkView>) =>
  links.filter((link) => link.kind !== "message" && (link.kind !== "task" || link.open === null));
