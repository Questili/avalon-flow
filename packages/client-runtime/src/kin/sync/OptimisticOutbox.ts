import type { KinChatId, KinOrgId, KinPersonId } from "@t3tools/contracts";

import type { SessionEndReason } from "./SessionEvictor.ts";

/**
 * `pending` may go out, `sending` is with the host, `queued` waits for the connection,
 * `paused_auth` waits for its author to sign in again and `failed` was refused for good: it never
 * goes out on its own and never holds the author's later items.
 */
export type OutboxItemState = "pending" | "sending" | "queued" | "paused_auth" | "failed";

/** Gaps between automatic tries of a retryable failure: doubling from 5 s, capped at a minute. */
const OUTBOX_RETRY_BASE_MS = 5_000;
export const OUTBOX_RETRY_MAX_MS = 60_000;
/** Retryable failures an item takes on its own before it waits for Try again. */
export const OUTBOX_AUTO_TRIES = 3;

/** How long to wait before automatic try `attempt` (1 for the first retry). */
export const outboxRetryDelay = (attempt: number): number =>
  Math.min(OUTBOX_RETRY_BASE_MS * 2 ** Math.max(0, attempt - 1), OUTBOX_RETRY_MAX_MS);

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
  /** Retryable failures since the last Try again; at `OUTBOX_AUTO_TRIES` it stops trying on its own. */
  readonly tries?: number;
  /** Why the host refused it for good, while `failed`. */
  readonly failure?: string;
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
  /**
   * A try failed in a way a resend may fix (offline, timeout, host busy). The item goes back in
   * line and returns how long to wait before the next try, or null once it has tried
   * `OUTBOX_AUTO_TRIES` times on its own and now waits as `queued` for `retry`.
   */
  readonly release: (key: OutboxItemKey) => number | null;
  /**
   * The host refused it for good (`not_allowed`, `not_found`, revoked access, a bad body): it
   * stops as `failed` with `reason`, and the author's next item may go.
   */
  readonly reject: (key: OutboxItemKey, reason: string) => void;
  /** Try again, by hand: a failed or stopped item goes back in line with its count reset. */
  readonly retry: (key: OutboxItemKey) => void;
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
  const fresh = (item: OutboxItem<P>): OutboxItem<P> => {
    const { failure: _failure, tries: _tries, ...rest } = item;
    return { ...rest, state: "pending" };
  };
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
      const line = items.filter(
        (item) =>
          item.orgId === orgId &&
          item.chatId === chatId &&
          item.authorPersonId === authorPersonId &&
          item.state !== "failed",
      );
      // A retried earlier item waits while a later one is with the host: one in flight at a time.
      if (line.some((item) => item.state === "sending")) return undefined;
      return line[0]?.state === "pending" ? line[0] : undefined;
    },
    markSending: (key) => {
      const claimed = items.some((item) => isItem(item, key) && item.state === "pending");
      if (claimed) update((item) => isItem(item, key) && item.state === "pending", "sending");
      return claimed;
    },
    release: (key) => {
      const held = items.find((item) => isItem(item, key) && item.state === "sending");
      if (held === undefined) return null;
      const tries = (held.tries ?? 0) + 1;
      const stopped = tries >= OUTBOX_AUTO_TRIES;
      set(
        items.map((item): OutboxItem<P> =>
          item === held ? { ...item, state: stopped ? "queued" : "pending", tries } : item,
        ),
      );
      return stopped ? null : outboxRetryDelay(tries);
    },
    reject: (key, reason) =>
      set(
        items.map((item): OutboxItem<P> =>
          isItem(item, key) && item.state !== "failed"
            ? { ...item, state: "failed", failure: reason }
            : item,
        ),
      ),
    retry: (key) =>
      set(
        items.map((item) =>
          isItem(item, key) &&
          (item.state === "failed" ||
            item.state === "queued" ||
            (item.state === "pending" && item.tries !== undefined))
            ? fresh(item)
            : item,
        ),
      ),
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
        update(
          (item) => item.orgId === orgId && item.state !== "paused_auth" && item.state !== "failed",
          "queued",
        );
      } else {
        update((item) => item.orgId === orgId && item.state !== "failed", "paused_auth");
      }
      return [];
    },
    // A new session starts the automatic tries over.
    resume: (orgId, personId) =>
      set(
        items.map((item) =>
          item.orgId === orgId &&
          item.authorPersonId === personId &&
          (item.state === "queued" ||
            item.state === "paused_auth" ||
            (item.state === "pending" && item.tries !== undefined))
            ? fresh(item)
            : item,
        ),
      ),
    endSession: (orgId, reason) => {
      if (reason === "session_lapsed") {
        update((item) => item.orgId === orgId && item.state !== "failed", "paused_auth");
      } else drop(orgId);
    },
  };
}
