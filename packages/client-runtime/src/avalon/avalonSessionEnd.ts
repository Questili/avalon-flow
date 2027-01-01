import type { AvalonChatId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import type { AvalonOutbox } from "./avalonOutbox.ts";
import type { AvalonWaitingStore } from "./avalonWaitingStore.ts";

import {
  createScopedSyncStore,
  createSessionEvictor,
  selectByScope,
  type SessionEndReason,
  type SessionEndTarget,
  type SessionEvictionReport,
  type SessionEvictorTimer,
  type SyncNamespace,
} from "./sync/index.ts";

/** How far a chat's stream has read; the feed itself stays in the stream's own state. */
export interface AvalonChatMark {
  readonly contiguousSeq: number;
  readonly changeSeq: number;
}

/**
 * Who a session belongs to on a client: one host's environment, which reaches one company.
 * `successor` is set when the host now names someone else (an identity switch): what is provably
 * theirs may stay.
 */
export interface AvalonSessionEnd extends SessionEndTarget<EnvironmentId> {
  readonly successor?: string | null;
}

export interface AvalonSessionAdapter {
  readonly name: string;
  readonly evict: (target: AvalonSessionEnd) => void | Promise<void>;
}

export type { SessionEndReason };

const CHAT_KIND = "chat";

/**
 * Ends a host's session on this device in one pass: the chat ledger goes at once, then every
 * registered adapter (outbox, waiting, previews, caches, drafts) runs under `SessionEvictor`, so
 * `removed > sign_out > session_lapsed` holds and one stuck store never holds the rest.
 */
export function createAvalonSessionEnds(options?: {
  readonly timer?: SessionEvictorTimer;
  readonly timeoutMs?: number;
}) {
  const evictor = createSessionEvictor<EnvironmentId>(options);
  const chats = createScopedSyncStore<AvalonChatMark>();
  // Bumped by each destructive end: streams that started before it are a gone session's traffic.
  const epochs = new Map<EnvironmentId, number>();
  // Re-admission clears the shared tombstone, but cannot revive handles from an older grant.
  const grants = new Map<EnvironmentId, Map<AvalonChatId, number>>();
  // The latest end per host still running; the next destructive end's pass starts after it.
  // `queued` holds while its pass still waits on an earlier one.
  const ending = new Map<
    EnvironmentId,
    {
      readonly sessionId: string;
      readonly report: Promise<SessionEvictionReport<EnvironmentId>>;
      queued: boolean;
    }
  >();
  // Each destructive end retires its own session, so a successor never outlives its end.
  const successors = new Map<string, string | null>();
  // Hosts whose last destructive end was someone else signing in there, not access ending.
  const passedOn = new Set<EnvironmentId>();
  const endListeners = new Set<(end: AvalonSessionEnd) => void>();
  const revokeListeners = new Set<() => void>();

  const namespaceOf = (environmentId: EnvironmentId): SyncNamespace => ({
    orgId: environmentId,
    sessionId: String(epochs.get(environmentId) ?? 0),
  });
  const keyOf = (target: SessionEndTarget<EnvironmentId>) =>
    `${target.orgId}\u0000${target.sessionId}`;

  const register = (adapter: AvalonSessionAdapter) =>
    evictor.register({
      name: adapter.name,
      evict: (target) => {
        const successor = successors.get(keyOf(target));
        return adapter.evict(successor === undefined ? target : { ...target, successor });
      },
    });

  const end = (
    environmentId: EnvironmentId,
    reason: SessionEndReason,
    successor?: string | null,
  ): Promise<SessionEvictionReport<EnvironmentId>> => {
    const namespace = namespaceOf(environmentId);
    const target = { orgId: environmentId, sessionId: namespace.sessionId, reason };
    const destructive = reason !== "session_lapsed";
    // A lapse keeps the same person's feed; any other end retires the session now.
    if (destructive) {
      grants.delete(environmentId);
      chats.evict(namespace);
      epochs.set(environmentId, Number(namespace.sessionId) + 1);
      if (successor !== undefined) successors.set(keyOf(target), successor);
      if (successor == null) passedOn.delete(environmentId);
      else passedOn.add(environmentId);
      const ended: AvalonSessionEnd = successor === undefined ? target : { ...target, successor };
      for (const listener of endListeners) listener(ended);
    }
    const held = ending.get(environmentId);
    // Only an end escalating a running lapse shares its session (`SessionEvictor` orders those);
    // any other waits for the pass before it, so a later full wipe always runs last.
    const direct = held === undefined || (held.sessionId === namespace.sessionId && !held.queued);
    const report = direct
      ? evictor.evict(target)
      : held.report.then(() => {
          entry.queued = false;
          return evictor.evict(target);
        });
    const entry = { sessionId: namespace.sessionId, report, queued: !direct };
    ending.set(environmentId, entry);
    void report.finally(() => {
      if (ending.get(environmentId) === entry) ending.delete(environmentId);
      if (destructive) successors.delete(keyOf(target));
    });
    return report;
  };

  /** Hears each destructive end as it begins, before any adapter runs; returns the unsubscribe. */
  const onEnd = (listener: (end: AvalonSessionEnd) => void) => {
    endListeners.add(listener);
    return () => void endListeners.delete(listener);
  };

  /**
   * One chat stream's place in the ledger, for the session it started in. `live` records each
   * step and says whether it may still show; it turns false for good once the session ends or
   * the chat is revoked, so a late event or save never reaches the screen or the device cache.
   */
  const chatScope = (environmentId: EnvironmentId, chatId: AvalonChatId) => {
    const namespace = namespaceOf(environmentId);
    const generation = () => grants.get(environmentId)?.get(chatId) ?? 0;
    const opened = generation();
    const held = () => selectByScope(chats.getState(), namespace, chatId);
    const entities = (mark: AvalonChatMark) => ({ [CHAT_KIND]: { [chatId]: mark } });
    const sessionGone = () =>
      namespaceOf(environmentId).sessionId !== namespace.sessionId || chats.isEvicted(namespace);
    // A chat revoked earlier in this session counts again only once the host answers for it.
    let admitted = !chats.isEvicted(namespace, chatId);
    const isGone = () =>
      sessionGone() || opened !== generation() || (admitted && chats.isEvicted(namespace, chatId));
    return {
      /** Records what the device kept; true when it may show. */
      hydrate: (mark: AvalonChatMark) => {
        if (isGone()) return false;
        chats.hydrateFromSnapshot(namespace, {
          scopes: [{ scopeId: chatId, cursor: 0, entities: entities(mark) }],
        });
        return held() !== undefined;
      },
      /** The host answered; false once the session ended or the chat was revoked. */
      live: (mark: AvalonChatMark) => {
        if (isGone()) return false;
        if (!admitted) {
          chats.admitScope(namespace, chatId);
          admitted = true;
        }
        chats.applyLiveSnapshot(namespace, {
          scopeId: chatId,
          cursor: (held()?.cursor ?? 0) + 1,
          entities: entities(mark),
        });
        return held() !== undefined;
      },
      /** Whether its session ended or the chat was revoked, held or not. */
      isGone,
      /** The viewer left or lost the chat. */
      revoke: () => {
        if (isGone()) return;
        const next = grants.get(environmentId) ?? new Map<AvalonChatId, number>();
        next.set(chatId, opened + 1);
        grants.set(environmentId, next);
        chats.evictScope(namespace, chatId);
        for (const listener of revokeListeners) listener();
      },
      /** Calls `onGone` once this scope is gone, at once if it already is; returns the unsubscribe. */
      onGone: (onGone: () => void) => {
        let fired = false;
        const check = () => {
          if (fired || !isGone()) return;
          fired = true;
          onGone();
        };
        check();
        if (fired) return () => {};
        const unsubscribe = onEnd(check);
        revokeListeners.add(check);
        return () => {
          unsubscribe();
          revokeListeners.delete(check);
        };
      },
    };
  };

  /** Whether the host's last end here was an identity switch: the next person's session is live. */
  const hasSuccessor = (environmentId: EnvironmentId) => passedOn.has(environmentId);

  return { register, end, onEnd, hasSuccessor, chatScope, chats, namespaceOf };
}

export type AvalonSessionEnds = ReturnType<typeof createAvalonSessionEnds>;

/**
 * The outbox and waiting steps web and phone share. A lapse keeps both for the same person's
 * return. An identity switch keeps only what is provably the successor's; a sign-out or removal
 * drops everything, then runs `afterOutbox` (such as the cache that notices the next person), and
 * only once the outbox is gone.
 */
export function avalonSessionStoreAdapters(stores: {
  readonly outbox: Pick<AvalonOutbox, "clearEnvironment" | "syncIdentity">;
  readonly waiting: Pick<AvalonWaitingStore, "clearEnvironment" | "keepPerson">;
  readonly afterOutbox?: (environmentId: EnvironmentId) => Promise<void>;
}): ReadonlyArray<AvalonSessionAdapter> {
  return [
    {
      name: "outbox",
      evict: async ({ orgId: environmentId, reason, successor }) => {
        if (reason === "session_lapsed") return;
        if (successor !== undefined) {
          return stores.outbox.syncIdentity(environmentId, successor, true);
        }
        await stores.outbox.clearEnvironment(environmentId);
        await stores.afterOutbox?.(environmentId);
      },
    },
    {
      name: "waiting",
      evict: async ({ orgId: environmentId, reason, successor }) => {
        if (reason === "session_lapsed") return;
        await (successor !== undefined
          ? stores.waiting.keepPerson(environmentId, successor)
          : stores.waiting.clearEnvironment(environmentId));
      },
    },
  ];
}

/** Names what failed or stalled in an end, for the app's log; empty when every step finished. */
export const avalonSessionEndProblems = (report: SessionEvictionReport<EnvironmentId>) =>
  report.results.filter((result) => result.outcome !== "done").map((result) => result.name);

/** This app's one ledger: web and phone each run one JS app, and every Avalon stream shares it. */
export const avalonSessionEnds = createAvalonSessionEnds();
