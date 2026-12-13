// oxlint-disable effecttsgo/global-date -- Cache records stamp their save time as ISO text.
import { EnvironmentSupervisor } from "../connection/index.ts";
import { subscribeKinDynamic } from "./kinSubscription.ts";
import { subscribeDynamicWithInput, subscriptionRetryDelay } from "../rpc/index.ts";
import { persistQuery } from "../state/queryPersistence.ts";
import { queryPersistenceKey } from "../state/runtime.ts";
import {
  KIN_CHAT_WS_METHODS,
  KinChatError,
  type EnvironmentId,
  type KinOrgId,
  type KinChatHistoryInput,
  type KinChatHistoryResult,
  type KinChatId,
  type KinChatsSubscribeInput,
  type KinChatStreamEvent,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import {
  applyKinChatEvent,
  applyKinChatHistory,
  applyKinInboxEvent,
  emptyKinChat,
  emptyKinInbox,
  KIN_CACHED_MESSAGE_LIMIT,
  KinChatState,
  KinInboxState,
  trimKinChatForCache,
  type KinChatClosedReason,
  type KinInboxEvent,
} from "./kinInboxModel.ts";
import { kinAccessEndSignals, kinEndedView } from "./kinAccessEnded.ts";
import { kinAccessEnded } from "./kinJoin.ts";
import { kinHeldAskCards } from "./kinLive.ts";
import { kinSessionEnds, type KinSessionEnds } from "./kinSessionEnd.ts";

/**
 * Forgets a chat's cached record when the viewer leaves it or loses access. Clients with a device
 * cache provide it beside `EnvironmentQueryStore`; without one, nothing is cached to forget.
 */
export class KinCacheEviction extends Context.Reference<
  (environmentId: EnvironmentId, key: string) => Effect.Effect<void>
>("@t3tools/client-runtime/kin/KinCacheEviction", { defaultValue: () => () => Effect.void }) {}

/** A stream's folded state, seeded from the device cache until the host answers. */
export interface KinSynced<A> {
  readonly access?: "ended";
  readonly value: A;
  /** False while only the cache has been read. */
  readonly live: boolean;
  /** When the shown value was last saved or received, ISO time; null with no cache. */
  readonly savedAt: string | null;
}

export const KIN_INBOX_LABEL = "kin:inbox";
export const KIN_CHAT_LABEL = "kin:chat";
/** Streams save at most this often; the last change is flushed when the stream stops. */
const KIN_CACHE_SAVE_INTERVAL = Duration.millis(1500);

const inboxCache = persistQuery(Schema.Struct({ inbox: KinInboxState, savedAt: Schema.String }));
/** Another person's rows and live wake-ups belong to the stream, not the offline cache. */
const cacheableInbox = <A extends { readonly inbox: KinInboxState }>(cached: A): A => {
  const { chats, waiting } = cached.inbox;
  const own = waiting.some((item) => item.waitsFor !== undefined)
    ? waiting.filter((item) => item.waitsFor === undefined)
    : waiting;
  const withoutWakeups = chats.some((chat) => chat.activeWakeups !== undefined)
    ? chats.map(({ activeWakeups: _active, ...chat }) => chat)
    : chats;
  return own === waiting && withoutWakeups === chats
    ? cached
    : { ...cached, inbox: { chats: withoutWakeups, waiting: own } };
};
const chatCache = persistQuery(
  Schema.Struct({
    chat: KinChatState,
    savedAt: Schema.String,
    /** The host's `accessStamp` the cached links were drawn under; absent from older builds. */
    accessStamp: Schema.optional(Schema.String),
  }),
);

const isKinChatError = Schema.is(KinChatError);

/** `unavailable` is the host's only retryable Kin error; `disabled` waits for the next session. */
export const isKinRetryable = (error: unknown): boolean =>
  isKinChatError(error) && error.reason === "unavailable";
const isKinRefusal = (
  error: unknown,
): error is KinChatError & { readonly reason: KinChatClosedReason } =>
  isKinChatError(error) && error.reason !== "unavailable";

const kinRetryDelay = (attempt: number) => subscriptionRetryDelay("1 second", attempt);

/** Waits for the next connected session after the current one. */
const nextSession = EnvironmentSupervisor.EnvironmentSupervisor.pipe(
  Effect.flatMap((supervisor) =>
    SubscriptionRef.changes(supervisor.session).pipe(
      Stream.drop(1),
      Stream.filter(Option.isSome),
      Stream.runHead,
    ),
  ),
);

/** Sleeps `delay`, cut short by the next connected session. True when a session ended it. */
const sleepUntilNextSession = (delay: Duration.Duration) =>
  Effect.race(Effect.sleep(delay).pipe(Effect.as(false)), nextSession.pipe(Effect.as(true)));

const isKinDisabled = (error: unknown): error is KinChatError =>
  isKinChatError(error) && error.reason === "disabled";

/** The first session other than `before` (connected, when asked); a change already made counts. */
const sessionAfter = (before: unknown, connected: boolean) =>
  EnvironmentSupervisor.EnvironmentSupervisor.pipe(
    Effect.flatMap((supervisor) =>
      SubscriptionRef.changes(supervisor.session).pipe(
        Stream.filter((session) => session !== before && (!connected || Option.isSome(session))),
        Stream.runHead,
      ),
    ),
  );

/**
 * The session as it stands, and a wait for the next change from it: the current one ended,
 * replaced or not. Read before anything is emitted, so a change meanwhile is never missed.
 */
const sessionEndedFromNow = EnvironmentSupervisor.EnvironmentSupervisor.pipe(
  Effect.flatMap((supervisor) => SubscriptionRef.get(supervisor.session)),
  Effect.map((before) => sessionAfter(before, false)),
);

/**
 * Kin is turned off until the host restarts, so after `disabled` the stream shows `onDisabled`.
 * That answer holds only for its session: when the session ends the stream shows `onSessionEnd`,
 * then resubscribes on the next connected session instead of ending.
 */
export function resubscribeWhenKinReturns<A, E, R>(
  stream: Stream.Stream<A, E, R>,
  onDisabled: Stream.Stream<A>,
  onSessionEnd: Stream.Stream<A>,
): Stream.Stream<A, E, R | EnvironmentSupervisor.EnvironmentSupervisor> {
  const run = (): Stream.Stream<A, E, R | EnvironmentSupervisor.EnvironmentSupervisor> =>
    stream.pipe(
      Stream.catchIf(isKinDisabled, () =>
        Stream.unwrap(
          sessionEndedFromNow.pipe(
            Effect.map((sessionEnded) =>
              onDisabled.pipe(
                Stream.concat(
                  Stream.fromEffect(sessionEnded).pipe(
                    Stream.flatMap((next) =>
                      onSessionEnd.pipe(
                        Stream.concat(
                          Option.exists(next, Option.isSome)
                            ? Stream.empty
                            : Stream.fromEffect(
                                sessionAfter(Option.getOrUndefined(next), true),
                              ).pipe(Stream.drain),
                        ),
                      ),
                    ),
                  ),
                ),
                Stream.concat(Stream.suspend(run)),
              ),
            ),
          ),
        ),
      ),
    );
  return run();
}

/**
 * Resubscribes after `unavailable`: 1 s, doubling to 30 s, starting over once events flow again
 * or a new session comes up.
 */
export function retryWhileKinUnavailable<A, E, R>(stream: Stream.Stream<A, E, R>) {
  let attempt = 0;
  const run = (): Stream.Stream<A, E, R | EnvironmentSupervisor.EnvironmentSupervisor> =>
    stream.pipe(
      Stream.onFirst(() =>
        Effect.sync(() => {
          attempt = 0;
        }),
      ),
      Stream.catchIf(isKinRetryable, () => {
        const delay = kinRetryDelay(attempt);
        attempt += 1;
        return Stream.fromEffect(
          sleepUntilNextSession(delay).pipe(
            Effect.map((newSession) => {
              if (newSession) attempt = 0;
            }),
          ),
        ).pipe(Stream.drain, Stream.concat(Stream.suspend(run)));
      }),
    );
  return Stream.suspend(run);
}

/**
 * Re-reads `kin.orgs.list` after `unavailable` with the streams' backoff, for a host known to be
 * Kin. Any other host, or a `disabled` answer, fails at once.
 */
export function retryKinProbe<A, E, R>(
  probe: Effect.Effect<A, E, R>,
  isKnownKin: () => boolean,
): Effect.Effect<A, E, R> {
  const run = (attempt: number): Effect.Effect<A, E, R> =>
    probe.pipe(
      Effect.catchIf(
        (error: E) => isKinRetryable(error) && isKnownKin(),
        () => Effect.sleep(kinRetryDelay(attempt)).pipe(Effect.andThen(run(attempt + 1))),
      ),
    );
  return run(0);
}

// The viewer's chat stream learns it left a chat; the list stream never says so.
const leftChatsByEnvironment = new Map<EnvironmentId, PubSub.PubSub<KinChatId>>();
function leftChats(environmentId: EnvironmentId): PubSub.PubSub<KinChatId> {
  let pubsub = leftChatsByEnvironment.get(environmentId);
  if (pubsub === undefined) {
    pubsub = Effect.runSync(PubSub.unbounded<KinChatId>());
    leftChatsByEnvironment.set(environmentId, pubsub);
  }
  return pubsub;
}

// Local flips on this device reach every open chat on that host before its next backlog.
const clearUpdatesByEnvironment = new Map<EnvironmentId, PubSub.PubSub<boolean>>();
function clearUpdatesOf(environmentId: EnvironmentId): PubSub.PubSub<boolean> {
  let pubsub = clearUpdatesByEnvironment.get(environmentId);
  if (pubsub === undefined) {
    pubsub = Effect.runSync(PubSub.unbounded<boolean>());
    clearUpdatesByEnvironment.set(environmentId, pubsub);
  }
  clearUpdatesTabs();
  return pubsub;
}

// Other tabs of this browser hear a saved flip too; the phone has no BroadcastChannel.
let clearUpdatesChannel: BroadcastChannel | undefined;
function clearUpdatesTabs(): BroadcastChannel | undefined {
  if (clearUpdatesChannel !== undefined || typeof BroadcastChannel === "undefined") {
    return clearUpdatesChannel;
  }
  clearUpdatesChannel = new BroadcastChannel("kin-clear-updates");
  (clearUpdatesChannel as { unref?: () => void }).unref?.();
  clearUpdatesChannel.addEventListener("message", (event: MessageEvent) => {
    const { environmentId, clearUpdates } = (event.data ?? {}) as Record<string, unknown>;
    const pubsub = clearUpdatesByEnvironment.get(environmentId as EnvironmentId);
    if (pubsub !== undefined && typeof clearUpdates === "boolean") {
      Effect.runSync(PubSub.publish(pubsub, clearUpdates));
    }
  });
  return clearUpdatesChannel;
}

/**
 * Runs a `kinClearUpdatesAfterReply` save and, only on success, applies the new value to every
 * chat open on this device for that host.
 */
export async function applyKinClearUpdatesSave(
  environmentId: EnvironmentId,
  clearUpdates: boolean,
  save: () => Promise<boolean>,
): Promise<boolean> {
  const saved = await save();
  if (saved) {
    Effect.runSync(PubSub.publish(clearUpdatesOf(environmentId), clearUpdates));
    clearUpdatesTabs()?.postMessage({ environmentId, clearUpdates });
  }
  return saved;
}

const currentEnvironmentId = EnvironmentSupervisor.EnvironmentSupervisor.pipe(
  Effect.map((supervisor) => supervisor.target.environmentId),
);

const nowIso = () => new Date().toISOString();

/** Keeps the latest value and saves it on an interval, then once more when the scope closes. */
const throttledSave = Effect.fnUntraced(function* <A, R>(
  save: (value: A) => Effect.Effect<void, never, R>,
) {
  let pending = Option.none<A>();
  const lock = yield* Semaphore.make(1);
  const flush = lock.withPermit(
    Effect.suspend(() => {
      if (Option.isNone(pending)) return Effect.void;
      const value = pending.value;
      pending = Option.none();
      return save(value);
    }),
  );
  yield* Effect.addFinalizer(() => flush);
  yield* flush.pipe(Effect.delay(KIN_CACHE_SAVE_INTERVAL), Effect.forever, Effect.forkScoped);
  return {
    offer: (value: A) => {
      pending = Option.some(value);
    },
    discard: () => {
      pending = Option.none();
    },
    discardAnd: <E, R>(effect: Effect.Effect<void, E, R>) =>
      lock.withPermit(
        Effect.suspend(() => {
          pending = Option.none();
          return effect;
        }),
      ),
  };
});

/**
 * Tells `reread` when the direct chats or the viewer's place in them change: being let message
 * a lead adds its chat, and losing that leaves the chat read-only. Also when a row that names no
 * agent (a group, the Team room) starts or stops working, so the leads list's `working` is fresh
 * for `kinWorkingAgents`. The first snapshot is the starting point and says nothing.
 */
export const onKinDirectChatsChange =
  (reread: (environmentId: EnvironmentId, orgIds: ReadonlyArray<KinOrgId>) => void) =>
  <E, R>(stream: Stream.Stream<KinSynced<KinInboxState>, E, R>) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const environmentId = yield* currentEnvironmentId;
        let seen: string | null = null;
        return stream.pipe(
          Stream.tap((view) =>
            Effect.sync(() => {
              const direct = view.value.chats.filter((chat) => chat.kind === "direct");
              const unnamed = view.value.chats.filter(
                (chat) =>
                  chat.working === true &&
                  !chat.members.some((member) => member.principal._tag === "agent"),
              );
              const key = [
                ...direct.map(
                  (chat) => `${chat.chatId}:${chat.members.map((m) => m.role).join(",")}`,
                ),
                ...unnamed.map((chat) => `working:${chat.chatId}`),
              ].join("|");
              if (seen !== null && seen !== key)
                reread(environmentId, [...new Set(view.value.chats.map((chat) => chat.orgId))]);
              seen = key;
            }),
          ),
        );
      }),
    );

export function kinInboxStream(
  input: Omit<KinChatsSubscribeInput, "resumeFrom">,
  sessionEnds: KinSessionEnds = kinSessionEnds,
) {
  return Stream.unwrap(
    Effect.gen(function* () {
      const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
      const { environmentId } = supervisor.target;
      const key = queryPersistenceKey(KIN_INBOX_LABEL, input);
      const evict = KinCacheEviction.use((evict) => evict(environmentId, key));
      if (kinAccessEnded(yield* SubscriptionRef.get(supervisor.state))) {
        yield* evict;
        return Stream.succeed(kinEndedView(emptyKinInbox));
      }
      // Taken before the disk read, so a session that ends during it never shows or saves again.
      const namespace = sessionEnds.namespaceOf(environmentId);
      const sessionGone = () =>
        sessionEnds.namespaceOf(environmentId).sessionId !== namespace.sessionId ||
        sessionEnds.chats.isEvicted(namespace);
      const cached = Option.map(yield* inboxCache.load(environmentId, key), cacheableInbox);
      if (sessionGone()) return Stream.succeed(kinEndedView(emptyKinInbox));
      // Set the moment this session ends here, before its queued end reaches the stream.
      let gone = false;
      let state = Option.match(cached, { onNone: () => emptyKinInbox, onSome: (c) => c.inbox });
      // The device cache omits live rows; only this stream can hold a resumable inbox.
      let cursor: string | null = null;
      let attempt: KinChatsSubscribeInput | undefined;
      let leftDuringOpen: Set<KinChatId> | undefined;
      let live = false;
      const saver = yield* throttledSave((value: { inbox: KinInboxState; savedAt: string }) =>
        Effect.suspend(() =>
          gone || sessionGone()
            ? Effect.void
            : inboxCache.save(environmentId, key, cacheableInbox(value)),
        ),
      );
      const events: Stream.Stream<
        { readonly request: KinChatsSubscribeInput | undefined; readonly event: KinInboxEvent },
        unknown,
        EnvironmentSupervisor.EnvironmentSupervisor
      > = Stream.merge(
        resubscribeWhenKinReturns(
          retryWhileKinUnavailable(
            subscribeDynamicWithInput(KIN_CHAT_WS_METHODS.chatsSubscribe, () =>
              Effect.sync(() => {
                attempt = {
                  ...input,
                  acceptPreview: true,
                  acceptWaitsFor: true,
                  acceptCompact: true,
                  resumeFrom: cursor,
                };
                leftDuringOpen = new Set();
                return attempt;
              }),
            ).pipe(Stream.map(([request, event]) => ({ request, event }))),
          ),
          Stream.empty,
          Stream.empty,
        ),
        Stream.fromPubSub(leftChats(environmentId)).pipe(
          Stream.map(
            (chatId) => ({ request: undefined, event: { _tag: "left", chatId } }) as const,
          ),
        ),
      );
      const accessEnding = kinAccessEndSignals(supervisor.state).pipe(
        Stream.map((event) => ({ request: undefined, event, keepCache: false })),
      );
      // This device ended the session (removal, sign-out, a new person): nothing more of it saves.
      // An identity switch leaves the cache, which notices the next person, in place.
      const sessionEnding = Stream.callback<{
        readonly request: undefined;
        readonly event: { readonly _tag: "ended" };
        readonly keepCache: boolean;
      }>((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            if (sessionGone()) {
              gone = true;
              saver.discard();
              Queue.offerUnsafe(queue, {
                request: undefined,
                event: { _tag: "ended" },
                keepCache: true,
              });
              return () => {};
            }
            return sessionEnds.onEnd((end) => {
              if (end.orgId !== environmentId) return;
              gone = true;
              saver.discard();
              Queue.offerUnsafe(queue, {
                request: undefined,
                event: { _tag: "ended" },
                keepCache: end.successor !== undefined,
              });
            });
          }),
          (unsubscribe) => Effect.sync(unsubscribe),
        ),
      );
      const updates = Stream.merge(events, Stream.merge(accessEnding, sessionEnding)).pipe(
        Stream.takeUntil(({ event }) => event._tag === "ended"),
        Stream.tap((update) =>
          update.event._tag !== "ended"
            ? Effect.void
            : saver.discardAnd("keepCache" in update && update.keepCache ? Effect.void : evict),
        ),
        Stream.map(({ request, event }): ReadonlyArray<KinSynced<KinInboxState>> => {
          if (event._tag === "ended") return [kinEndedView(emptyKinInbox)];
          if (gone || sessionGone()) return [];
          // An old socket may have queued another event before the new one took its cursor.
          if (request !== undefined && request !== attempt) return [];

          let next = applyKinInboxEvent(state, event);
          if (event._tag === "snapshot" || event._tag === "resumed") {
            if (leftDuringOpen !== undefined && leftDuringOpen.size > 0) {
              for (const chatId of leftDuringOpen)
                next = applyKinInboxEvent(next, { _tag: "left", chatId });
              cursor = null;
            } else {
              const heldPreview = event.chats.some(
                (chat) =>
                  chat.lastMessage?.progress === true &&
                  state.chats.some((held) => held.chatId === chat.chatId),
              );
              cursor = heldPreview ? null : event.cursor;
            }
            leftDuringOpen = undefined;
          } else if (event._tag === "left") {
            leftDuringOpen?.add(event.chatId);
            cursor = null;
          } else if (cursor !== null) {
            // A dropped upsert or a held preview diverges from the server's checkpoint.
            const differs =
              event._tag === "chat" &&
              (next === state || event.chat.lastMessage?.progress === true);
            cursor = differs ? null : event.cursor;
          }
          if (next === state && live) return [];
          const savedAt = nowIso();
          if (next !== state) saver.offer({ inbox: next, savedAt });
          state = next;
          live = true;
          return [{ value: next, live: true, savedAt }];
        }),
        Stream.flattenIterable,
      );
      return Option.match(cached, {
        onNone: () => updates,
        onSome: (c) =>
          Stream.succeed<KinSynced<KinInboxState>>({
            value: c.inbox,
            live: false,
            savedAt: c.savedAt,
          }).pipe(Stream.concat(updates)),
      });
    }),
  );
}

/** Stream events this client draws: "Seen by" and typing. A host without them ignores the list. */
const KIN_CHAT_ACCEPT_EVENTS = ["reads", "typing"];

const kinCachedPartChanged = (a: KinChatState, b: KinChatState) =>
  a.messages !== b.messages ||
  a.widgets !== b.widgets ||
  a.contiguousSeq !== b.contiguousSeq ||
  a.changeSeq !== b.changeSeq ||
  a.reads !== b.reads ||
  a.reactions !== b.reactions ||
  a.needsHistoryReload !== b.needsHistoryReload ||
  a.clearUpdates !== b.clearUpdates ||
  (a.presence !== b.presence &&
    kinHeldAskCards(a.messages, a.presence)?.readThroughSeq !==
      kinHeldAskCards(b.messages, b.presence)?.readThroughSeq);

/** Reads one page of `kin.chat.history`; the client wires in its scope-checked command. */
export type KinReadHistory<E, R> = (
  input: KinChatHistoryInput,
) => Effect.Effect<KinChatHistoryResult, E, R>;

/**
 * `accessMoves` emits when what the viewer may see could have changed (their access, places or
 * projects); the latest page is read again then, so a link they lost goes from what is on screen.
 */
export function makeKinChatStream<E, R>(
  readHistory: KinReadHistory<E, R>,
  accessMoves?: (environmentId: EnvironmentId) => Stream.Stream<string>,
  sessionEnds: KinSessionEnds = kinSessionEnds,
) {
  return (input: { readonly chatId: KinChatId }) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const environmentId = yield* currentEnvironmentId;
        const key = queryPersistenceKey(KIN_CHAT_LABEL, input);
        // Taken before the disk read, so a session that ends during it keeps its rows off screen.
        const scope = sessionEnds.chatScope(environmentId, input.chatId);
        const mark = (chat: KinChatState) => ({
          contiguousSeq: chat.contiguousSeq,
          changeSeq: chat.changeSeq,
        });
        const cached = Option.filter(yield* chatCache.load(environmentId, key), (c) =>
          scope.hydrate(mark(c.chat)),
        );
        if (scope.isGone()) {
          return Stream.succeed<KinSynced<KinChatState>>(kinEndedView(emptyKinChat));
        }
        // Set once the session ended or the chat was revoked: nothing more shows or saves.
        let gone = false;
        let state = Option.match(cached, { onNone: () => emptyKinChat, onSome: (c) => c.chat });
        let live = false;
        let shownAt = Option.match(cached, { onNone: () => null, onSome: (c) => c.savedAt });
        let savedMessages = Option.exists(cached, (c) => c.chat.messages.length > 0);
        let accessStamp = Option.getOrUndefined(cached)?.accessStamp;
        const clearUpdatesSub = yield* PubSub.subscribe(clearUpdatesOf(environmentId));
        const saver = yield* throttledSave(
          (value: { chat: KinChatState; savedAt: string; accessStamp?: string }) =>
            Effect.suspend(() =>
              gone || scope.isGone() ? Effect.void : chatCache.save(environmentId, key, value),
            ),
        );
        const save = (chat: KinChatState, savedAt: string) => {
          if (gone || scope.isGone()) return;
          const trimmed = trimKinChatForCache(chat);
          // A reset empties the feed until history refills it; keep the cached messages.
          if (trimmed.messages.length > 0 || !savedMessages) {
            saver.offer({
              chat: trimmed,
              savedAt,
              ...(accessStamp === undefined ? {} : { accessStamp }),
            });
            savedMessages = trimmed.messages.length > 0;
          }
        };
        const restamp = (stamp: string) =>
          Effect.sync(() => {
            if (gone || scope.isGone()) return;
            accessStamp = stamp;
            save(state, shownAt ?? nowIso());
          });
        const forget = Effect.suspend(() => {
          gone = true;
          scope.revoke();
          // After any save already writing, so the eviction is the cache's last word.
          return saver.discardAnd(KinCacheEviction.use((evict) => evict(environmentId, key)));
        });
        const endedView = (): KinSynced<KinChatState> => {
          gone = true;
          saver.discard();
          return kinEndedView(emptyKinChat);
        };
        const ended = (): ReadonlyArray<KinSynced<KinChatState>> => [endedView()];
        // The session ended or the chat was revoked elsewhere: the feed goes now, not on next
        // traffic, even while the stream waits out `disabled` or `unavailable`.
        const sessionGone = Stream.callback<KinSynced<KinChatState>>((queue) =>
          Effect.acquireRelease(
            Effect.sync(() =>
              scope.onGone(() => {
                if (!gone) Queue.offerUnsafe(queue, endedView());
              }),
            ),
            (unsubscribe) => Effect.sync(unsubscribe),
          ),
        );

        // Set while a `disabled` or session-ended view shows, so the next event shows live.
        let shownClosed = false;
        const step = (next: KinChatState): ReadonlyArray<KinSynced<KinChatState>> => {
          if (gone || (next === state && live && !shownClosed)) return [];
          if (!scope.live(mark(next))) return ended();
          shownClosed = false;
          const savedAt = nowIso();
          shownAt = savedAt;
          // Live state is not cached, but a presence change can release the cached tail.
          if (next !== state && kinCachedPartChanged(state, next)) save(next, savedAt);
          state = next;
          live = true;
          return [{ value: next, live: true, savedAt }];
        };
        const onClearUpdates = (clearUpdates: boolean): ReadonlyArray<KinSynced<KinChatState>> => {
          if (gone || scope.isGone() || (state.clearUpdates ?? false) === clearUpdates) return [];
          const next = { ...state, clearUpdates };
          const savedAt = nowIso();
          shownAt = savedAt;
          save(next, savedAt);
          state = next;
          return [{ value: next, live, savedAt }];
        };

        const rereadLatest = (applied: Effect.Effect<void> = Effect.void) =>
          Effect.suspend(() =>
            readHistory({
              chatId: input.chatId,
              beforeSeq: state.contiguousSeq + 1,
              limit: KIN_CACHED_MESSAGE_LIMIT,
            }),
          ).pipe(
            Effect.map((page) => step(applyKinChatHistory(state, page))),
            Effect.tap(() => applied),
            Effect.catchCause((cause) =>
              Effect.logWarning("Kin latest page reload failed", cause).pipe(
                Effect.as<ReadonlyArray<KinSynced<KinChatState>>>([]),
              ),
            ),
          );

        const onEvent = Effect.fnUntraced(function* (event: KinChatStreamEvent) {
          // A cleared chat's cached messages go too, even though the feed is empty for now.
          if (event._tag === "reset" && event.cleared === true) savedMessages = false;
          const views = [...step(applyKinChatEvent(state, event))];
          // Ended or revoked: nothing after the ended view may read again or restamp the cache.
          if (gone) return views;
          if (state.left) {
            yield* forget;
            yield* PubSub.publish(leftChats(environmentId), input.chatId);
            return views;
          }
          if (event._tag === "reset") views.push(...(yield* rereadLatest()));
          else if (
            event._tag === "backlog" &&
            event.accessStamp !== undefined &&
            event.accessStamp !== accessStamp
          ) {
            // Links are drawn per reader; a moved stamp means the cached ones may be stale. A
            // first stamp says nothing about the cache, and a failed read keeps the old one.
            if (accessStamp === undefined) yield* restamp(event.accessStamp);
            else views.push(...(yield* rereadLatest(restamp(event.accessStamp))));
          }
          return views;
        });

        // A wait between sessions shows what was held only while its session still stands.
        const stillHeld = (view: () => KinSynced<KinChatState>): KinSynced<KinChatState> =>
          gone || scope.isGone() ? endedView() : view();
        const closedView = (reason: KinChatClosedReason): KinSynced<KinChatState> => ({
          value: { ...state, closed: reason },
          live: true,
          savedAt: nowIso(),
        });
        const subscription = retryWhileKinUnavailable(
          subscribeKinDynamic(KIN_CHAT_WS_METHODS.chatSubscribe, () =>
            Effect.sync(() =>
              state.contiguousSeq > 0 || state.messages.length > 0
                ? {
                    chatId: input.chatId,
                    afterSeq: state.contiguousSeq,
                    afterChangeSeq: state.changeSeq,
                    acceptEvents: KIN_CHAT_ACCEPT_EVENTS,
                  }
                : { chatId: input.chatId, acceptEvents: KIN_CHAT_ACCEPT_EVENTS },
            ),
          ).pipe(
            Stream.mapEffect(onEvent),
            Stream.merge(
              accessMoves === undefined
                ? Stream.empty
                : accessMoves(environmentId).pipe(
                    Stream.changes,
                    Stream.drop(1),
                    Stream.filter(() => !gone && state.contiguousSeq > 0),
                    Stream.mapEffect(() => rereadLatest()),
                  ),
              // The chat's own subscription decides when this stream ends.
              { haltStrategy: "left" },
            ),
            Stream.merge(
              Stream.fromSubscription(clearUpdatesSub).pipe(Stream.map(onClearUpdates)),
              { haltStrategy: "left" },
            ),
            Stream.flattenIterable,
          ),
        );
        const updates = resubscribeWhenKinReturns(
          subscription,
          Stream.sync(() => {
            shownClosed = true;
            return stillHeld(() => closedView("disabled"));
          }),
          // Kin may be back on the next session; show the feed as last received until it answers.
          Stream.sync(() => stillHeld(() => ({ value: state, live: false, savedAt: shownAt }))),
        ).pipe(
          Stream.catchIf(isKinRefusal, (error) =>
            Stream.fromEffect(
              Effect.gen(function* () {
                if (error.reason === "not_found" || error.reason === "not_allowed") yield* forget;
                return closedView(error.reason);
              }),
            ),
          ),
          Stream.merge(sessionGone, { haltStrategy: "left" }),
          // A save already writing finishes before the stream ends; none starts after it.
          Stream.tap((view) =>
            view.access === "ended" ? saver.discardAnd(Effect.void) : Effect.void,
          ),
          Stream.takeUntil(
            (view) =>
              view.access === "ended" ||
              view.value.left ||
              (view.value.closed !== null && view.value.closed !== "disabled"),
          ),
        );
        return Option.match(cached, {
          onNone: () => updates,
          onSome: (c) =>
            Stream.succeed<KinSynced<KinChatState>>({
              value: state,
              live: false,
              savedAt: c.savedAt,
            }).pipe(Stream.concat(updates)),
        });
      }),
    );
}
