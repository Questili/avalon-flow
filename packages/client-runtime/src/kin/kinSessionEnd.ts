import type { EnvironmentId, KinChatId } from "@t3tools/contracts";

import type { KinOutbox } from "./kinOutbox.ts";
import type { KinWaitingStore } from "./kinWaitingStore.ts";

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
export interface KinChatMark {
  readonly contiguousSeq: number;
  readonly changeSeq: number;
}

/**
 * Who a session belongs to on a client: one host's environment, which reaches one company.
 * `successor` is set when the host now names someone else (an identity switch): what is provably
 * theirs may stay.
 */
export interface KinSessionEnd extends SessionEndTarget<EnvironmentId> {
  readonly successor?: string | null;
}

export interface KinSessionAdapter {
  readonly name: string;
  readonly evict: (target: KinSessionEnd) => void | Promise<void>;
}

export type { SessionEndReason };

const CHAT_KIND = "chat";

/**
 * Ends a host's session on this device in one pass: the chat ledger goes at once, then every
 * registered adapter (outbox, waiting, previews, caches, drafts) runs under `SessionEvictor`, so
 * `removed > sign_out > session_lapsed` holds and one stuck store never holds the rest.
 */
export function createKinSessionEnds(options?: {
  readonly timer?: SessionEvictorTimer;
  readonly timeoutMs?: number;
}) {
  const evictor = createSessionEvictor<EnvironmentId>(options);
  const chats = createScopedSyncStore<KinChatMark>();
  // Bumped by each destructive end: streams that started before it are a gone session's traffic.
  const epochs = new Map<EnvironmentId, number>();
  const ending = new Map<
    EnvironmentId,
    { readonly namespace: SyncNamespace; report: Promise<SessionEvictionReport<EnvironmentId>> }
  >();
  const successors = new Map<string, string | null>();

  const namespaceOf = (environmentId: EnvironmentId): SyncNamespace => ({
    orgId: environmentId,
    sessionId: String(epochs.get(environmentId) ?? 0),
  });
  const keyOf = (target: SessionEndTarget<EnvironmentId>) =>
    `${target.orgId}\u0000${target.sessionId}`;

  const register = (adapter: KinSessionAdapter) =>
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
    const held = ending.get(environmentId);
    const namespace = held?.namespace ?? namespaceOf(environmentId);
    // A lapse keeps the same person's feed; only a destructive end retires the session.
    if (
      reason !== "session_lapsed" &&
      namespace.sessionId === namespaceOf(environmentId).sessionId
    ) {
      chats.evict(namespace);
      epochs.set(environmentId, Number(namespace.sessionId) + 1);
    }
    const target = { orgId: environmentId, sessionId: namespace.sessionId, reason };
    if (successor !== undefined) successors.set(keyOf(target), successor);
    const report = evictor.evict(target);
    const entry = held ?? { namespace, report };
    entry.report = report;
    ending.set(environmentId, entry);
    void report.finally(() => {
      if (entry.report !== report) return;
      ending.delete(environmentId);
      successors.delete(keyOf(target));
    });
    return report;
  };

  /**
   * One chat stream's place in the ledger, for the session it started in. `live` records each
   * step and says whether it may still show; it turns false for good once the session ends or
   * the chat is revoked, so a late event or save never reaches the screen or the device cache.
   */
  const chatScope = (environmentId: EnvironmentId, chatId: KinChatId) => {
    const namespace = namespaceOf(environmentId);
    const held = () => selectByScope(chats.getState(), namespace, chatId);
    const entities = (mark: KinChatMark) => ({ [CHAT_KIND]: { [chatId]: mark } });
    chats.admitScope(namespace, chatId);
    let everHeld = false;
    const noteHeld = () => {
      everHeld ||= held() !== undefined;
      return held() !== undefined;
    };
    return {
      /** Shows what the device kept; false when the session already ended. */
      hydrate: (mark: KinChatMark) => {
        chats.hydrateFromSnapshot(namespace, {
          scopes: [{ scopeId: chatId, cursor: 0, entities: entities(mark) }],
        });
        return noteHeld();
      },
      live: (mark: KinChatMark) => {
        chats.applyLiveSnapshot(namespace, {
          scopeId: chatId,
          cursor: (held()?.cursor ?? 0) + 1,
          entities: entities(mark),
        });
        return noteHeld();
      },
      /** Whether this scope was held and is now wiped: its session ended or the chat was revoked. */
      isGone: () => everHeld && held() === undefined,
      /** The viewer left or lost the chat. */
      revoke: () => chats.evictScope(namespace, chatId),
      /** Calls `onGone` once this scope is wiped; returns the unsubscribe. */
      onGone: (onGone: () => void) => {
        let was = held() !== undefined;
        return chats.subscribe(() => {
          const now = held() !== undefined;
          if (was && !now) onGone();
          was = now;
        });
      },
    };
  };

  return { register, end, chatScope, chats, namespaceOf };
}

export type KinSessionEnds = ReturnType<typeof createKinSessionEnds>;

/**
 * The outbox and waiting steps web and phone share. A lapse keeps both for the same person's
 * return. An identity switch keeps only what is provably the successor's; a sign-out or removal
 * drops everything, then runs `afterOutbox` (such as the cache that notices the next person), and
 * only once the outbox is gone.
 */
export function kinSessionStoreAdapters(stores: {
  readonly outbox: Pick<KinOutbox, "clearEnvironment" | "syncIdentity">;
  readonly waiting: Pick<KinWaitingStore, "clearEnvironment" | "keepPerson">;
  readonly afterOutbox?: (environmentId: EnvironmentId) => Promise<void>;
}): ReadonlyArray<KinSessionAdapter> {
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
export const kinSessionEndProblems = (report: SessionEvictionReport<EnvironmentId>) =>
  report.results.filter((result) => result.outcome !== "done").map((result) => result.name);

/** This app's one ledger: web and phone each run one JS app, and every Kin stream shares it. */
export const kinSessionEnds = createKinSessionEnds();
