import {
  KinMessageId,
  type KinChatId,
  type KinDocDetail,
  type KinRecordLink,
  type KinRecordRef,
} from "@t3tools/contracts";
import { msg } from "gt-i18n";

const KIN_LINKED_GROUPS = ["records", "docs", "chats"] as const;
export type KinLinkedGroupName = (typeof KIN_LINKED_GROUPS)[number];

export const KIN_LINKED = {
  title: "Linked",
  group: {
    records: "Spaces",
    docs: "Files",
    chats: "Chats",
  } satisfies Record<KinLinkedGroupName, string>,
  /** A message link the host gave no label. */
  message: msg("Where this came from"),
  /** A message link into a chat this reader isn't in: told in words, not linked. */
  closedChat: (agent: string | null) =>
    agent === null ? "Where this came from: a chat" : `Where this came from: a chat with ${agent}`,
  more: (count: number) => `${count} more`,
  unlisted: (count: number) => `${count} more not shown`,
} as const;

/** What a linked row opens. A record is found by its id; its Space is looked up on the way. */
export type KinLinkedOpen =
  | { readonly _tag: "chat"; readonly chatId: KinChatId; readonly messageId: KinMessageId }
  | { readonly _tag: "doc"; readonly key: string }
  | { readonly _tag: "record"; readonly key: string };

/** One linked thing; `title` is null for a message the host gave no label, for the screen to word. */
export interface KinLinkedItem {
  readonly group: KinLinkedGroupName;
  readonly key: string;
  /** Never blank for a record: an untitled one falls back to its key. */
  readonly title: string | null;
  /** Null for a chat this reader may not open: the row is told, not tapped. */
  readonly open: KinLinkedOpen | null;
  /** A deleted doc: still linked, and opens to its Restore. */
  readonly deleted?: true;
}
export interface KinLinkedGroup {
  readonly group: KinLinkedGroupName;
  readonly items: ReadonlyArray<KinLinkedItem>;
  /** Past `items`, in this group. */
  readonly more: number;
}
export interface KinLinked {
  readonly groups: ReadonlyArray<KinLinkedGroup>;
  /** Docs linking here past the host's cap, in no group the host named. */
  readonly unlisted: number;
}

const DOC_KEY = /^D-[1-9]\d*$/;

const refItem = (ref: Pick<KinRecordRef, "key" | "title">, deleted?: true): KinLinkedItem => {
  const doc = DOC_KEY.test(ref.key);
  return {
    ...(deleted === true ? { deleted } : {}),
    group: doc ? "docs" : "records",
    key: ref.key,
    title: ref.title.trim() || ref.key,
    open: { _tag: doc ? "doc" : "record", key: ref.key },
  };
};

const linkItem = (link: KinRecordLink): KinLinkedItem | null => {
  if (link.kind === "record")
    return link.record === undefined ? null : refItem(link.record, link.deleted);
  if (link.kind !== "message") return null;
  const said = { group: "chats", key: link.target } as const;
  if (link.chatId !== null)
    return {
      ...said,
      title: link.label,
      open: { _tag: "chat", chatId: link.chatId, messageId: KinMessageId.make(link.target) },
    };
  return link.closedChat === undefined
    ? null
    : { ...said, title: KIN_LINKED.closedChat(link.closedChat.agent), open: null };
};

/**
 * A doc's links both ways, grouped Spaces · Files · Chats, each at most `limit` with how many more.
 * The records it is filed under are left out: the doc's page names them itself.
 */
export function kinLinked(
  doc: Pick<KinDocDetail, "key" | "links" | "linkedFrom" | "linkedFromMore">,
  limit = 5,
  /** Groups opened past `limit` in place: the doc already holds the rest. */
  expanded: ReadonlySet<KinLinkedGroupName> = new Set(),
): KinLinked {
  const items = new Map<string, KinLinkedItem>();
  for (const link of [...doc.links, ...(doc.linkedFrom ?? [])]) {
    const item = linkItem(link);
    if (item !== null && item.key !== doc.key && !items.has(item.key)) items.set(item.key, item);
  }
  const groups = KIN_LINKED_GROUPS.flatMap((group): ReadonlyArray<KinLinkedGroup> => {
    const all = [...items.values()].filter((item) => item.group === group);
    const shown = expanded.has(group) ? all : all.slice(0, limit);
    return all.length === 0 ? [] : [{ group, items: shown, more: all.length - shown.length }];
  });
  return { groups, unlisted: doc.linkedFromMore ?? 0 };
}
