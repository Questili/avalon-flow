import type { KinChatId, KinOrgId, KinPersonId } from "@t3tools/contracts";

import type { SessionEndReason } from "./SessionEvictor.ts";

/**
 * `pending` may go out, `sending` is with the host, `queued` waits for the connection and
 * `paused_auth` waits for its author to sign in again.
 */
export type OutboxItemState = "pending" | "sending" | "queued" | "paused_auth";

/**
 * Why sending stopped for a company. Only `removed_from_team` drops what waits; the rest hold it
 * so it goes out, in order, once the session is back.
 */
export type OutboxFailureReason =
  | "removed_from_team"
  | "session_lapsed"
  | "host_restored"
  | "offline";

export interface OutboxItem<P> {
  /** Written once on the device; the host dedupes a resend by it, and echoes it on ack. */
  readonly clientRequestId: string;
  readonly orgId: KinOrgId;
  readonly chatId: KinChatId;
  /** The signed-in person who wrote it, never the connection's current state. */
  readonly authorPersonId: KinPersonId;
  readonly payload: P;
  readonly state: OutboxItemState;
}

/**
 * What names one item. Two people (or two companies) may pick the same `clientRequestId`; neither
 * may ever see, claim or ack the other's item through it.
 */
export interface OutboxItemKey {
  readonly orgId: KinOrgId;
  readonly authorPersonId: KinPersonId;
  readonly clientRequestId: string;
}

const isItem = (item: OutboxItemKey, key: OutboxItemKey) =>
  item.clientRequestId === key.clientRequestId &&
  item.orgId === key.orgId &&
  item.authorPersonId === key.authorPersonId;

export interface OutboxEnqueue<P> {
  readonly clientRequestId: string;
  readonly orgId: KinOrgId;
  readonly chatId: KinChatId;
  readonly authorPersonId: KinPersonId;
  readonly payload: P;
}

/** Whether a waiting item is the viewer's own; it stays so through every disconnect. */
export const isOwnOutboxItem = (item: OutboxItem<unknown>, viewer: KinPersonId | null) =>
  viewer !== null && item.authorPersonId === viewer;

export interface OptimisticOutbox<P> {
  /** Every item in the order written. The same array until something changes. */
  readonly items: () => ReadonlyArray<OutboxItem<P>>;
  readonly subscribe: (listener: () => void) => () => void;
  /**
   * Adds an item, or returns the one already held under the same key in the same chat. Throws when
   * that key is already held for another chat: the host would take the resend as the first message.
   */
  readonly enqueue: (input: OutboxEnqueue<P>) => OutboxItem<P>;
  /**
   * The author's oldest item in the chat when it may go out now. One at a time per author and chat
   * keeps their order; another person's held item never blocks theirs.
   */
  readonly next: (
    orgId: KinOrgId,
    chatId: KinChatId,
    authorPersonId: KinPersonId,
  ) => OutboxItem<P> | undefined;
  /** Claims a `pending` item for sending; returns whether it did. */
  readonly markSending: (key: OutboxItemKey) => boolean;
  /** The host has it. Repeat or unknown acks are no-ops; returns whether one was removed. */
  readonly ack: (key: OutboxItemKey) => boolean;
  /** Returns the items dropped (only for `removed_from_team`). */
  readonly fail: (orgId: KinOrgId, reason: OutboxFailureReason) => ReadonlyArray<OutboxItem<P>>;
  /**
   * The session is back for `personId`: their held items may go out again. Another person's stay
   * paused, since a different session must never send words in their name.
   */
  readonly resume: (orgId: KinOrgId, personId: KinPersonId) => void;
  /** `SessionEvictor`'s step for this outbox. */
  readonly endSession: (orgId: KinOrgId, reason: SessionEndReason) => void;
}

export function createOptimisticOutbox<P>(): OptimisticOutbox<P> {
  let items: ReadonlyArray<OutboxItem<P>> = [];
  const listeners = new Set<() => void>();

  const set = (next: ReadonlyArray<OutboxItem<P>>) => {
    if (next.length === items.length && next.every((item, i) => item === items[i])) return;
    items = next;
    for (const listener of listeners) listener();
  };
  const update = (match: (item: OutboxItem<P>) => boolean, state: OutboxItemState) =>
    set(items.map((item) => (match(item) && item.state !== state ? { ...item, state } : item)));
  const drop = (orgId: KinOrgId) => {
    const dropped = items.filter((item) => item.orgId === orgId);
    set(items.filter((item) => item.orgId !== orgId));
    return dropped;
  };

  return {
    items: () => items,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    enqueue: (input) => {
      const held = items.find((item) => isItem(item, input));
      if (held !== undefined) {
        if (held.chatId === input.chatId) return held;
        throw new Error("This clientRequestId is already held for another chat");
      }
      const item: OutboxItem<P> = { ...input, state: "pending" };
      set([...items, item]);
      return item;
    },
    next: (orgId, chatId, authorPersonId) => {
      const head = items.find(
        (item) =>
          item.orgId === orgId && item.chatId === chatId && item.authorPersonId === authorPersonId,
      );
      return head?.state === "pending" ? head : undefined;
    },
    markSending: (key) => {
      const claimed = items.some((item) => isItem(item, key) && item.state === "pending");
      if (claimed) update((item) => isItem(item, key) && item.state === "pending", "sending");
      return claimed;
    },
    ack: (key) => {
      const next = items.filter((item) => !isItem(item, key));
      // Decided before `set`, so a listener that enqueues again can't flip the answer.
      const removed = next.length < items.length;
      set(next);
      return removed;
    },
    fail: (orgId, reason) => {
      if (reason === "removed_from_team") return drop(orgId);
      // A send cut off mid-flight may have reached the host; resending is safe by `clientRequestId`.
      if (reason === "offline") {
        // Going offline never lifts a pause that waits on sign-in.
        update((item) => item.orgId === orgId && item.state !== "paused_auth", "queued");
      } else {
        update((item) => item.orgId === orgId, "paused_auth");
      }
      return [];
    },
    resume: (orgId, personId) =>
      update(
        (item) =>
          item.orgId === orgId &&
          item.authorPersonId === personId &&
          (item.state === "queued" || item.state === "paused_auth"),
        "pending",
      ),
    endSession: (orgId, reason) => {
      if (reason === "session_lapsed") update((item) => item.orgId === orgId, "paused_auth");
      else drop(orgId);
    },
  };
}
