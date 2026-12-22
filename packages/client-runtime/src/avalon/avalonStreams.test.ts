import {
  AVAILABLE_CONNECTION_STATE,
  ConnectionBlockedError,
  EnvironmentSupervisor,
  PrimaryConnectionTarget,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "../connection/index.ts";
import { subscriptionRetryDelay, type RpcSession } from "../rpc/index.ts";
import { EnvironmentQueryStore } from "../state/queryPersistence.ts";
import { queryPersistenceKey } from "../state/runtime.ts";
import {
  EnvironmentId,
  AVALON_CHAT_WS_METHODS,
  AvalonChatError,
  AvalonAgentId,
  AvalonMemberId,
  AvalonPersonId,
  AvalonWakeupId,
  AvalonWidgetId,
  ThreadId,
  type AvalonChatHistoryInput,
  AvalonChatId,
  type AvalonChatListEvent,
  type AvalonChatStreamEvent,
  type AvalonChatSubscribeInput,
  type AvalonChatsSubscribeInput,
  type AvalonChatSummary,
  type AvalonMessage,
  type AvalonPulseEvent,
  type AvalonPulseFact,
  type AvalonPulseSubscribeInput,
  type AvalonWaitingItem,
  STORED_ID,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import { buildAvalonFeedRows } from "./avalonChatFeed.ts";
import { AvalonChatState, AvalonInboxState } from "./avalonInboxModel.ts";
import { avalonPulseLiveStream } from "./avalonPulseStream.ts";
import { createAvalonSessionEnds } from "./avalonSessionEnd.ts";
import {
  applyAvalonClearUpdatesSave,
  isAvalonRetryable,
  AVALON_CHAT_LABEL,
  AVALON_INBOX_LABEL,
  AvalonCacheEviction,
  avalonInboxStream,
  makeAvalonChatStream,
  onAvalonDirectChatsChange,
  retryAvalonProbe,
  type AvalonSynced,
} from "./avalonStreams.ts";

const environmentId = EnvironmentId.make(STORED_ID.hostSubject);
const chatId = "c1" as AvalonChatId;
const at = "2026-11-08T09:00:00.000Z";

const message = (seq: number, body = `message ${seq}`) =>
  ({
    orgId: "org",
    chatId,
    messageId: `m${seq}`,
    seq,
    author: { _tag: "system" },
    authorRole: "owner",
    kind: "text",
    body,
    intent: null,
    mentions: [],
    replyTo: null,
    widgetId: null,
    floorRunId: null,
    status: "posted",
    sentBy: null,
    createdAt: at,
    editedAt: null,
  }) as unknown as AvalonMessage;

const summary = (id: string) =>
  ({
    orgId: "org",
    chatId: id,
    kind: "direct",
    title: id,
    teamId: null,
    lastSeq: 1,
    lastMessageAt: at,
    createdAt: at,
    archivedAt: null,
    members: [],
    lastMessage: null,
    unread: 0,
  }) as unknown as AvalonChatSummary;

const leftEvent = {
  _tag: "member",
  member: { orgId: "org", chatId, memberId: "me", leftAt: at },
} as unknown as AvalonChatStreamEvent;

const chatRowKey = queryPersistenceKey(AVALON_CHAT_LABEL, { chatId });
const cachedChat = {
  messages: [message(1), message(2)],
  widgets: [],
  reactions: [],
  contiguousSeq: 2,
  changeSeq: 7,
  drafts: [],
  presence: [],
  reads: {},
  readSeq: null,
  memberChanges: 0,
  needsHistoryReload: false,
  clearedSeq: 0,
  left: false,
  closed: null,
};
const CachedChat = Schema.fromJsonString(
  Schema.toCodecJson(
    Schema.Struct({
      chat: AvalonChatState,
      savedAt: Schema.String,
      accessStamp: Schema.optional(Schema.String),
    }),
  ),
);
const encodeCachedChat = Schema.encodeSync(CachedChat);
const decodeCachedChat = Schema.decodeSync(CachedChat);
const inboxRowKey = queryPersistenceKey(AVALON_INBOX_LABEL, {});
const CachedInbox = Schema.fromJsonString(
  Schema.toCodecJson(Schema.Struct({ inbox: AvalonInboxState, savedAt: Schema.String })),
);
const encodeCachedInbox = Schema.encodeSync(CachedInbox);
const decodeCachedInbox = Schema.decodeSync(CachedInbox);

/** An in-memory device cache: rows keyed by query key, as a client's store would hold them. */
function fakeCache(rows: Map<string, string>) {
  return <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(EnvironmentQueryStore, {
        load: (_environmentId, key) => Effect.sync(() => Option.fromNullishOr(rows.get(key))),
        save: (_environmentId, key, payload) => Effect.sync(() => void rows.set(key, payload)),
      }),
      Effect.provideService(AvalonCacheEviction, (_environmentId, key) =>
        Effect.sync(() => void rows.delete(key)),
      ),
    );
}

function fakeSession(streams: {
  readonly chat: (
    input: AvalonChatSubscribeInput,
  ) => Stream.Stream<AvalonChatStreamEvent, AvalonChatError>;
  readonly inbox:
    | Stream.Stream<AvalonChatListEvent, AvalonChatError>
    | ((input: AvalonChatsSubscribeInput) => Stream.Stream<AvalonChatListEvent, AvalonChatError>);
  readonly pulse?: (
    input: AvalonPulseSubscribeInput,
  ) => Stream.Stream<AvalonPulseEvent, AvalonChatError>;
}): RpcSession {
  return {
    client: {
      [AVALON_CHAT_WS_METHODS.chatSubscribe]: streams.chat,
      [AVALON_CHAT_WS_METHODS.chatsSubscribe]:
        typeof streams.inbox === "function" ? streams.inbox : () => streams.inbox,
      "avalon.pulse.subscribe": streams.pulse ?? (() => Stream.never),
    },
    initialConfig: Effect.never,
    subscribeServerConfig: () => Stream.never,
    ready: Effect.void,
    probe: Effect.void,
    inboundFrames: Effect.succeed(0),
    closed: Effect.never,
  } as unknown as RpcSession;
}

const provider = Effect.fnUntraced(function* (
  activeSession: SubscriptionRef.SubscriptionRef<Option.Option<RpcSession>>,
  rows: Map<string, string>,
  state?: SubscriptionRef.SubscriptionRef<SupervisorConnectionState>,
) {
  const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    target: new PrimaryConnectionTarget({
      environmentId,
      label: "Avalon host",
      httpBaseUrl: "https://avalon.example.test",
      wsBaseUrl: "wss://avalon.example.test",
    }),
    state:
      state ?? (yield* SubscriptionRef.make<SupervisorConnectionState>(AVAILABLE_CONNECTION_STATE)),
    session: activeSession,
    prepared: yield* SubscriptionRef.make<Option.Option<PreparedConnection>>(Option.none()),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
  return <A, E>(effect: Effect.Effect<A, E, EnvironmentSupervisor.EnvironmentSupervisor>) =>
    effect.pipe(
      Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
      fakeCache(rows),
    );
});

const avalonError = (reason: AvalonChatError["reason"]) =>
  new AvalonChatError({ reason, message: reason });

const fact = (key: string, title = key) =>
  ({
    sense: "task_late",
    family: "work",
    key,
    subject: { kind: "record", key: "W-1", title },
    scope: {},
    since: at,
    consequence: title,
    actor: { _tag: "owner" },
    sensitive: false,
    wake: "now",
    handled: null,
  }) as unknown as AvalonPulseFact;

// What the chat stream asks a host for beyond its messages: "Seen by" and typing.
const acceptEvents = ["reads", "typing"];

describe("Avalon streams", () => {
  it.each([
    [0, 1_000],
    [1, 2_000],
    [2, 4_000],
    [3, 8_000],
    [4, 16_000],
    [5, 30_000],
    [6, 30_000],
    [7, 30_000],
    [8, 30_000],
    [9, 30_000],
    [10, 30_000],
    [11, 30_000],
    [12, 30_000],
    [13, 30_000],
    [14, 30_000],
    [15, 30_000],
    [16, 30_000],
    [17, 30_000],
    [18, 30_000],
    [19, 30_000],
    [20, 30_000],
  ])("keeps the previous retry delay for attempt %i", (attempt, millis) => {
    expect(subscriptionRetryDelay("1 second", attempt)).toEqual(Duration.millis(millis));
  });

  it.effect(
    "Needs attention folds what moved, and a new session names the page held so nothing is resent",
    () =>
      Effect.gen(function* () {
        const subscribed = yield* Queue.unbounded<AvalonPulseSubscribeInput>();
        const asOf = at as unknown as Extract<AvalonPulseEvent, { _tag: "changed" }>["asOf"];
        const replies: Array<Stream.Stream<AvalonPulseEvent, AvalonChatError>> = [
          Stream.make<ReadonlyArray<AvalonPulseEvent>>(
            {
              _tag: "snapshot",
              read: { asOf, total: 2, facts: [fact("a"), fact("b")] },
              hash: "h1",
            },
            {
              _tag: "changed",
              asOf,
              total: 2,
              updated: [fact("b", "b moved"), fact("c")],
              removed: ["a"],
              hash: "h2",
            },
          ).pipe(Stream.concat(Stream.fail(avalonError("unavailable")))),
          Stream.make<ReadonlyArray<AvalonPulseEvent>>(
            { _tag: "current", hash: "h2" },
            { _tag: "changed", asOf, total: 1, updated: [], removed: ["b"], hash: "h3" },
          ).pipe(Stream.concat(Stream.never)),
        ];
        const activeSession = yield* SubscriptionRef.make<Option.Option<RpcSession>>(
          Option.some(
            fakeSession({
              chat: () => Stream.never,
              inbox: Stream.never,
              pulse: (input) =>
                Stream.fromEffect(Queue.offer(subscribed, input)).pipe(
                  Stream.drain,
                  Stream.concat(replies.shift() ?? Stream.never),
                ),
            }),
          ),
        );
        const provide = yield* provider(activeSession, new Map());
        const pages = yield* Queue.unbounded<ReadonlyArray<string>>();
        yield* avalonPulseLiveStream({ orgId: "org" as AvalonPulseSubscribeInput["orgId"] }).pipe(
          Stream.runForEach((read) =>
            Queue.offer(
              pages,
              read.facts.map((one) => `${one.key}:${one.subject.title}`),
            ),
          ),
          provide,
          Effect.forkChild,
        );
        expect(yield* Queue.take(subscribed)).toEqual({ orgId: "org" });
        expect(yield* Queue.take(pages)).toEqual(["a:a", "b:b"]);
        expect(yield* Queue.take(pages)).toEqual(["b:b moved", "c:c"]);
        yield* TestClock.adjust(1000);
        expect(yield* Queue.take(subscribed)).toEqual({ orgId: "org", held: "h2" });
        // `current` shows nothing new; the change after it applies to the page held.
        expect(yield* Queue.take(pages)).toEqual(["c:c"]);
      }),
  );

  it.each([
    ["unavailable", true],
    ["disabled", false],
    ["not_found", false],
    ["not_allowed", false],
    ["invalid_state", false],
    ["limit", false],
    ["widget_changed", false],
  ] as const)("retries a %s Avalon error: %s", (reason, retryable) => {
    expect(isAvalonRetryable(avalonError(reason))).toBe(retryable);
  });

  it.effect(
    "backs off 1 s doubling to 30 s, starts over once events flow, and ends on a refusal",
    () =>
      Effect.gen(function* () {
        const subscribed = yield* Queue.unbounded<AvalonChatSubscribeInput>();
        const backlogThrough = (seq: number, lastChangeSeq: number) =>
          Stream.make({
            _tag: "backlog",
            messages: [message(seq)],
            widgets: [],
            lastSeq: seq,
            lastChangeSeq,
          } as unknown as AvalonChatStreamEvent);
        const replies = [
          ...Array.from({ length: 6 }, () => Stream.fail(avalonError("unavailable"))),
          backlogThrough(1, 4).pipe(Stream.concat(Stream.fail(avalonError("unavailable")))),
          backlogThrough(2, 5).pipe(Stream.concat(Stream.fail(avalonError("limit")))),
        ];
        const activeSession = yield* SubscriptionRef.make<Option.Option<RpcSession>>(
          Option.some(
            fakeSession({
              chat: (input) =>
                Stream.fromEffect(Queue.offer(subscribed, input)).pipe(
                  Stream.drain,
                  Stream.concat(replies.shift() ?? Stream.never),
                ),
              inbox: Stream.never,
            }),
          ),
        );
        const provide = yield* provider(activeSession, new Map());
        const views = yield* Queue.unbounded<AvalonSynced<AvalonChatState>>();
        const fiber = yield* makeAvalonChatStream(() => Effect.never)({ chatId }).pipe(
          Stream.runForEach((view) => Queue.offer(views, view)),
          provide,
          Effect.forkChild,
        );
        const resubscribesAfter = (seconds: number) =>
          Effect.gen(function* () {
            yield* TestClock.adjust(seconds * 1000 - 1);
            expect(yield* Queue.size(subscribed)).toBe(0);
            yield* TestClock.adjust(1);
            return yield* Queue.take(subscribed);
          });

        expect(yield* Queue.take(subscribed)).toEqual({ chatId, acceptEvents });
        for (const seconds of [1, 2, 4, 8, 16, 30]) {
          expect(yield* resubscribesAfter(seconds)).toEqual({ chatId, acceptEvents });
        }
        expect((yield* Queue.take(views)).value).toMatchObject({ contiguousSeq: 1, changeSeq: 4 });
        // Events flowed, so the next outage waits 1 s again.
        expect(yield* resubscribesAfter(1)).toEqual({
          chatId,
          afterSeq: 1,
          afterChangeSeq: 4,
          acceptEvents,
        });
        expect((yield* Queue.take(views)).value).toMatchObject({ contiguousSeq: 2, changeSeq: 5 });
        expect((yield* Queue.take(views)).value.closed).toBe("limit");
        yield* Fiber.join(fiber);
        expect(yield* Queue.size(subscribed)).toBe(0);
      }),
  );

  it.effect("resubscribes as soon as a new session comes up during a backoff", () =>
    Effect.gen(function* () {
      const subscribed = yield* Queue.unbounded<AvalonChatSubscribeInput>();
      const session = (reply: Stream.Stream<AvalonChatStreamEvent, AvalonChatError>) =>
        fakeSession({
          chat: (input) =>
            Stream.fromEffect(Queue.offer(subscribed, input)).pipe(
              Stream.drain,
              Stream.concat(reply),
            ),
          inbox: Stream.never,
        });
      const activeSession = yield* SubscriptionRef.make<Option.Option<RpcSession>>(
        Option.some(session(Stream.fail(avalonError("unavailable")))),
      );
      const provide = yield* provider(activeSession, new Map());
      const fiber = yield* makeAvalonChatStream(() => Effect.never)({ chatId }).pipe(
        Stream.runDrain,
        provide,
        Effect.forkChild,
      );
      expect(yield* Queue.take(subscribed)).toEqual({ chatId, acceptEvents });
      yield* TestClock.adjust(1000);
      expect(yield* Queue.take(subscribed)).toEqual({ chatId, acceptEvents });
      // Now in the 2 s wait; the host comes back on a new session without the clock moving.
      yield* SubscriptionRef.set(activeSession, Option.some(session(Stream.never)));
      expect(yield* Queue.take(subscribed)).toEqual({ chatId, acceptEvents });
      yield* TestClock.adjust(30_000);
      expect(yield* Queue.size(subscribed)).toBe(0);
      yield* Fiber.interrupt(fiber);
    }),
  );

  it.effect.each([
    ["not_found", false],
    ["not_allowed", false],
    ["disabled", true],
    ["limit", true],
    ["invalid_state", true],
  ] as const)("on a %s refusal keeps the cached chat: %s", ([reason, kept]) =>
    Effect.gen(function* () {
      const rows = new Map<string, string>();
      rows.set(
        chatRowKey,
        encodeCachedChat({
          chat: {
            messages: [message(1)],
            widgets: [],
            reactions: [],
            contiguousSeq: 1,
            changeSeq: 0,
            reads: {},
            readSeq: null,
            memberChanges: 0,
            drafts: [],
            presence: [],
            needsHistoryReload: false,
            clearedSeq: 0,
            left: false,
            closed: null,
          },
          savedAt: "cached-at",
        }),
      );
      const activeSession = yield* SubscriptionRef.make<Option.Option<RpcSession>>(
        Option.some(
          fakeSession({ chat: () => Stream.fail(avalonError(reason)), inbox: Stream.never }),
        ),
      );
      const provide = yield* provider(activeSession, rows);
      // `disabled` waits for Avalon to come back instead of ending.
      const views = yield* makeAvalonChatStream(() => Effect.never)({ chatId }).pipe(
        Stream.takeUntil((view) => view.value.closed !== null),
        Stream.runCollect,
        provide,
      );
      expect(views.at(-1)?.value.closed).toBe(reason);
      expect(rows.has(chatRowKey)).toBe(kept);
    }),
  );

  it.effect.each(["snapshot", "resumed"] as const)(
    "keeps the previous inbox preview on a progress %s and clears its cursor",
    (_tag) =>
      Effect.gen(function* () {
        const inbox = yield* Queue.unbounded<AvalonChatListEvent>();
        const views = yield* Queue.unbounded<AvalonSynced<AvalonInboxState>>();
        const subscribed = yield* Deferred.make<AvalonChatsSubscribeInput>();
        const activeSession = yield* SubscriptionRef.make<Option.Option<RpcSession>>(
          Option.some(fakeSession({ chat: () => Stream.never, inbox: Stream.fromQueue(inbox) })),
        );
        const provide = yield* provider(activeSession, new Map());
        const fiber = yield* avalonInboxStream({}).pipe(
          Stream.runForEach((view) => Queue.offer(views, view)),
          provide,
          Effect.forkChild,
        );
        const held = { ...summary("c1"), lastMessage: message(1, "Previous reply") };
        yield* Queue.offer(inbox, { _tag: "snapshot", chats: [held], waiting: [], cursor: "held" });
        expect((yield* Queue.take(views)).value.chats[0]?.lastMessage?.body).toBe("Previous reply");
        yield* Queue.offer(inbox, {
          ...(_tag === "resumed" ? { _tag, removedWaiting: [] } : { _tag }),
          chats: [
            {
              ...held,
              lastSeq: 2,
              unread: 3,
              lastMessage: { ...message(2, "Still working"), progress: true },
            },
          ],
          waiting: [],
          cursor: "progress",
        });
        const row = (yield* Queue.take(views)).value.chats[0];
        expect(row?.lastMessage?.body).toBe("Previous reply");
        expect(row?.unread).toBe(3);
        yield* SubscriptionRef.set(
          activeSession,
          Option.some(
            fakeSession({
              chat: () => Stream.never,
              inbox: (input) =>
                Stream.fromEffect(Deferred.succeed(subscribed, input)).pipe(
                  Stream.drain,
                  Stream.concat(Stream.never),
                ),
            }),
          ),
        );
        expect((yield* Deferred.await(subscribed)).resumeFrom).toBeNull();
        yield* Fiber.interrupt(fiber);
      }),
  );

  it.effect("drops buffered inbox events from before the cursor was requested", () =>
    Effect.gen(function* () {
      const output = yield* Queue.unbounded<AvalonSynced<AvalonInboxState>>();
      const release = yield* Deferred.make<void>();
      const buffer = yield* Deferred.make<void>();
      const subscribed = yield* Deferred.make<AvalonChatsSubscribeInput>();
      const oldInbox = Stream.succeed<AvalonChatListEvent>({
        _tag: "snapshot",
        chats: [summary("held")],
        waiting: [],
        cursor: "held",
      }).pipe(
        Stream.concat(
          Stream.succeed<AvalonChatListEvent>({
            _tag: "chat",
            chat: summary("old-socket"),
            cursor: "old",
          }),
        ),
        Stream.onEnd(Deferred.succeed(buffer, undefined)),
      );
      const activeSession = yield* SubscriptionRef.make<Option.Option<RpcSession>>(
        Option.some(fakeSession({ chat: () => Stream.never, inbox: oldInbox })),
      );
      const provide = yield* provider(activeSession, new Map());
      const fiber = yield* avalonInboxStream({}).pipe(
        Stream.runForEach((view) =>
          Queue.offer(output, view).pipe(
            Effect.andThen(view.value.chats.length === 1 ? Deferred.await(release) : Effect.void),
          ),
        ),
        provide,
        Effect.forkChild,
      );
      expect((yield* Queue.take(output)).value.chats.map((chat) => chat.chatId)).toEqual(["held"]);
      yield* Deferred.await(buffer);
      yield* SubscriptionRef.set(
        activeSession,
        Option.some(
          fakeSession({
            chat: () => Stream.never,
            inbox: (input) =>
              Stream.fromEffect(Deferred.succeed(subscribed, input)).pipe(
                Stream.drain,
                Stream.concat(
                  Stream.succeed<AvalonChatListEvent>({
                    _tag: "resumed",
                    chats: [],
                    groups: [
                      {
                        orgId: summary("held").orgId,
                        personId: AvalonPersonId.make("reader"),
                        role: "member",
                        kind: "team_group",
                        since: 0,
                        rows: [
                          [
                            AvalonChatId.make("new-socket"),
                            AvalonMemberId.make("reader"),
                            "An updated group",
                            0,
                            1,
                            2,
                            1,
                            "The rendered preview",
                          ],
                        ],
                      },
                    ],
                    waiting: [],
                    removedWaiting: [],
                    cursor: "fresh",
                  }),
                ),
                Stream.concat(Stream.never),
              ),
          }),
        ),
      );
      expect(yield* Deferred.await(subscribed)).toMatchObject({
        resumeFrom: "held",
      });
      yield* Deferred.succeed(release, undefined);
      const chats = (yield* Queue.take(output)).value.chats;
      expect(chats.map((chat) => chat.chatId)).toEqual(["held", "new-socket"]);
      expect(chats[1]?.lastLine?.text).toBe("The rendered preview");
      yield* Fiber.interrupt(fiber);
    }),
  );

  it.effect("drops an open feed the moment its session ends, and never saves it again", () =>
    Effect.gen(function* () {
      const events = yield* Queue.unbounded<AvalonChatStreamEvent>();
      const views = yield* Queue.unbounded<AvalonSynced<AvalonChatState>>();
      const rows = new Map<string, string>();
      const activeSession = yield* SubscriptionRef.make<Option.Option<RpcSession>>(
        Option.some(fakeSession({ chat: () => Stream.fromQueue(events), inbox: Stream.never })),
      );
      const provide = yield* provider(activeSession, rows);
      const ends = createAvalonSessionEnds();
      const open = () =>
        makeAvalonChatStream(
          () => Effect.never,
          undefined,
          ends,
        )({ chatId }).pipe(
          Stream.runForEach((view) => Queue.offer(views, view)),
          provide,
          Effect.forkChild,
        );
      const fiber = yield* open();
      yield* Queue.offer(events, {
        _tag: "backlog",
        messages: [message(1)],
        widgets: [],
        lastSeq: 1,
        lastChangeSeq: 1,
      } as unknown as AvalonChatStreamEvent);
      expect((yield* Queue.take(views)).value.contiguousSeq).toBe(1);
      yield* TestClock.adjust(2000);
      const saved = rows.get(chatRowKey);
      expect(saved).toBeDefined();

      // A message lands, then the person signs out before the throttled save runs.
      yield* Queue.offer(events, { _tag: "message", message: message(2) } as AvalonChatStreamEvent);
      expect((yield* Queue.take(views)).value.contiguousSeq).toBe(2);
      void ends.end(environmentId, "sign_out");
      expect(yield* Queue.take(views)).toMatchObject({ access: "ended", value: { messages: [] } });
      yield* Fiber.join(fiber);
      // Late traffic for the gone session reaches neither the screen nor the device cache.
      yield* Queue.offer(events, { _tag: "message", message: message(3) } as AvalonChatStreamEvent);
      yield* TestClock.adjust(2000);
      expect(rows.get(chatRowKey)).toBe(saved);
      expect(yield* Queue.size(views)).toBe(0);

      // The next session opens the same chat as usual.
      const next = yield* open();
      expect((yield* Queue.take(views)).value.contiguousSeq).toBe(1);
      yield* Fiber.interrupt(next);
    }),
  );

  it.effect("never shows a gone session's feed again while it waits for Avalon to return", () =>
    Effect.gen(function* () {
      const views = yield* Queue.unbounded<AvalonSynced<AvalonChatState>>();
      const activeSession = yield* SubscriptionRef.make<Option.Option<RpcSession>>(
        Option.some(
          fakeSession({
            chat: () =>
              Stream.make({
                _tag: "backlog",
                messages: [message(1)],
                widgets: [],
                lastSeq: 1,
                lastChangeSeq: 1,
              } as unknown as AvalonChatStreamEvent).pipe(
                Stream.concat(Stream.fail(avalonError("disabled"))),
              ),
            inbox: Stream.never,
          }),
        ),
      );
      const provide = yield* provider(activeSession, new Map());
      const ends = createAvalonSessionEnds();
      const fiber = yield* makeAvalonChatStream(
        () => Effect.never,
        undefined,
        ends,
      )({ chatId }).pipe(
        Stream.runForEach((view) => Queue.offer(views, view)),
        provide,
        Effect.forkChild,
      );
      expect((yield* Queue.take(views)).value.contiguousSeq).toBe(1);
      expect((yield* Queue.take(views)).value.closed).toBe("disabled");
      void ends.end(environmentId, "removed");
      // The host goes: the wait would show the feed as last received, but its session is gone.
      yield* SubscriptionRef.set(activeSession, Option.none());
      expect(yield* Queue.take(views)).toMatchObject({ access: "ended", value: { messages: [] } });
      yield* Fiber.join(fiber);
    }),
  );

  it.effect("reopens a chat after a refusal revoked it, in the same session", () =>
    Effect.gen(function* () {
      let refuse = true;
      const activeSession = yield* SubscriptionRef.make<Option.Option<RpcSession>>(
        Option.some(
          fakeSession({
            chat: () =>
              refuse
                ? Stream.fail(avalonError("not_allowed"))
                : Stream.make({
                    _tag: "backlog",
                    messages: [message(1)],
                    widgets: [],
                    lastSeq: 1,
                    lastChangeSeq: 1,
                  } as unknown as AvalonChatStreamEvent).pipe(Stream.concat(Stream.never)),
            inbox: Stream.never,
          }),
        ),
      );
      const provide = yield* provider(activeSession, new Map());
      const ends = createAvalonSessionEnds();
      const refused = yield* makeAvalonChatStream(
        () => Effect.never,
        undefined,
        ends,
      )({
        chatId,
      }).pipe(Stream.runCollect, provide);
      expect(refused.at(-1)?.value.closed).toBe("not_allowed");

      refuse = false;
      const reopened = yield* makeAvalonChatStream(
        () => Effect.never,
        undefined,
        ends,
      )({
        chatId,
      }).pipe(Stream.take(1), Stream.runCollect, provide);
      expect(reopened[0]?.value.contiguousSeq).toBe(1);
    }),
  );

  it.effect("ends a feed at once while it waits out Avalon turned off", () =>
    Effect.gen(function* () {
      const views = yield* Queue.unbounded<AvalonSynced<AvalonChatState>>();
      const provide = yield* provider(
        yield* SubscriptionRef.make<Option.Option<RpcSession>>(
          Option.some(
            fakeSession({ chat: () => Stream.fail(avalonError("disabled")), inbox: Stream.never }),
          ),
        ),
        new Map(),
      );
      const ends = createAvalonSessionEnds();
      const fiber = yield* makeAvalonChatStream(
        () => Effect.never,
        undefined,
        ends,
      )({ chatId }).pipe(
        Stream.runForEach((view) => Queue.offer(views, view)),
        provide,
        Effect.forkChild,
      );
      expect((yield* Queue.take(views)).value.closed).toBe("disabled");
      // The host stays up: nothing but the end itself replaces the feed.
      void ends.end(environmentId, "removed");
      expect(yield* Queue.take(views)).toMatchObject({ access: "ended" });
      yield* Fiber.join(fiber);
    }),
  );

  it.effect("ends a feed that ends before the host's first word, cache and all", () =>
    Effect.gen(function* () {
      const rows = new Map([
        [chatRowKey, encodeCachedChat({ chat: cachedChat, savedAt: "cached-at" })],
      ]);
      const views = yield* Queue.unbounded<AvalonSynced<AvalonChatState>>();
      const provide = yield* provider(
        yield* SubscriptionRef.make<Option.Option<RpcSession>>(
          Option.some(fakeSession({ chat: () => Stream.never, inbox: Stream.never })),
        ),
        rows,
      );
      const ends = createAvalonSessionEnds();
      const fiber = yield* makeAvalonChatStream(
        () => Effect.never,
        undefined,
        ends,
      )({ chatId }).pipe(
        Stream.runForEach((view) => Queue.offer(views, view)),
        provide,
        Effect.forkChild,
      );
      expect((yield* Queue.take(views)).live).toBe(false);
      void ends.end(environmentId, "sign_out");
      expect(yield* Queue.take(views)).toMatchObject({ access: "ended" });
      yield* Fiber.join(fiber);
      // The device's copy is the session end's to forget, never this stream's to write again.
      expect(rows.get(chatRowKey)).toBe(
        encodeCachedChat({ chat: cachedChat, savedAt: "cached-at" }),
      );
    }),
  );

  it.effect("never restamps the cache for a backlog whose reread lands after the end", () =>
    Effect.gen(function* () {
      const saved = encodeCachedChat({ chat: cachedChat, savedAt: "cached-at", accessStamp: "a" });
      const rows = new Map([[chatRowKey, saved]]);
      const events = yield* Queue.unbounded<AvalonChatStreamEvent>();
      const provide = yield* provider(
        yield* SubscriptionRef.make<Option.Option<RpcSession>>(
          Option.some(fakeSession({ chat: () => Stream.fromQueue(events), inbox: Stream.never })),
        ),
        rows,
      );
      const ends = createAvalonSessionEnds();
      // The session ends while the moved stamp's reread is in flight.
      const readHistory = () =>
        Effect.sync(() => {
          void ends.end(environmentId, "removed");
          return { messages: [message(1), message(2)], widgets: [], hasMore: false };
        });
      yield* Queue.offer(events, {
        _tag: "backlog",
        messages: [],
        widgets: [],
        lastSeq: 2,
        lastChangeSeq: 7,
        accessStamp: "b",
      } as unknown as AvalonChatStreamEvent);
      const seen = yield* makeAvalonChatStream(
        readHistory,
        undefined,
        ends,
      )({ chatId }).pipe(Stream.runCollect, provide);
      expect(seen.at(-1)).toMatchObject({ access: "ended" });
      yield* TestClock.adjust(2000);
      expect(rows.get(chatRowKey)).toBe(saved);
    }),
  );

  it.effect(
    "drops the inbox when its session ends here, keeping the cache only for a successor",
    () =>
      Effect.gen(function* () {
        for (const successor of [undefined, "p-ben"]) {
          const rows = new Map<string, string>();
          const views = yield* Queue.unbounded<AvalonSynced<AvalonInboxState>>();
          const provide = yield* provider(
            yield* SubscriptionRef.make<Option.Option<RpcSession>>(
              Option.some(
                fakeSession({
                  chat: () => Stream.never,
                  inbox: Stream.make({
                    _tag: "snapshot",
                    chats: [summary("c1")],
                    waiting: [],
                    cursor: null,
                  } as unknown as AvalonChatListEvent).pipe(Stream.concat(Stream.never)),
                }),
              ),
            ),
            rows,
          );
          const ends = createAvalonSessionEnds();
          const fiber = yield* avalonInboxStream({}, ends).pipe(
            Stream.runForEach((view) => Queue.offer(views, view)),
            provide,
            Effect.forkChild,
          );
          expect((yield* Queue.take(views)).value.chats).toHaveLength(1);
          // A row a previous save left, which only a full end forgets.
          rows.set(inboxRowKey, "kept");
          void ends.end(environmentId, "sign_out", successor);
          expect(yield* Queue.take(views)).toMatchObject({ access: "ended" });
          expect((yield* Fiber.await(fiber))._tag).toBe("Success");
          // The snapshot's pending save never lands under whoever comes next.
          expect(rows.get(inboxRowKey)).toBe(successor === undefined ? undefined : "kept");
        }
      }),
  );

  it.effect("shows nothing of an inbox whose session ends while its cache loads", () =>
    Effect.gen(function* () {
      const ends = createAvalonSessionEnds();
      const saved = encodeCachedInbox({
        inbox: { chats: [summary("c1")], waiting: [] },
        savedAt: at,
      });
      let subscribed = 0;
      // The person signs out while the device's copy is still being read.
      const rows = new (class extends Map<string, string> {
        override get(key: string) {
          if (key === inboxRowKey) void ends.end(environmentId, "sign_out");
          return super.get(key);
        }
      })([[inboxRowKey, saved]]);
      const provide = yield* provider(
        yield* SubscriptionRef.make<Option.Option<RpcSession>>(
          Option.some(
            fakeSession({
              chat: () => Stream.never,
              inbox: () => {
                subscribed++;
                return Stream.never;
              },
            }),
          ),
        ),
        rows,
      );
      const seen = yield* avalonInboxStream({}, ends).pipe(
        Stream.runCollect,
        provide,
        Effect.orDie,
      );
      expect(seen).toMatchObject([{ access: "ended", value: { chats: [], waiting: [] } }]);
      expect(subscribed).toBe(0);
      yield* TestClock.adjust(2000);
      expect(rows.get(inboxRowKey)).toBe(saved);
    }),
  );

  it.effect("ends the inbox stream when the session ends between cached load and subscribe", () =>
    Effect.gen(function* () {
      const saved = JSON.stringify({
        inbox: { chats: [summary("c1")], waiting: [] },
        savedAt: "2026-04-01T00:00:00.000Z",
      });
      const rows = new Map<string, string>([[inboxRowKey, saved]]);
      const ends = createAvalonSessionEnds();
      const provide = yield* provider(
        yield* SubscriptionRef.make<Option.Option<RpcSession>>(
          Option.some(
            fakeSession({
              chat: () => Stream.never,
              inbox: Stream.never,
            }),
          ),
        ),
        rows,
      );
      const seen: Array<AvalonSynced<AvalonInboxState>> = [];
      yield* avalonInboxStream({}, ends).pipe(
        Stream.tap((view) =>
          Effect.sync(() => {
            seen.push(view);
            // Fire the end right after the cached view emits, before the live updates stream subscribes.
            if (seen.length === 1) void ends.end(environmentId, "sign_out", "p-ben");
          }),
        ),
        Stream.runDrain,
        provide,
        Effect.orDie,
      );
      expect(seen).toMatchObject([
        { live: false, value: { chats: [summary("c1")], waiting: [] } },
        { access: "ended", value: { chats: [], waiting: [] } },
      ]);
      expect(rows.get(inboxRowKey)).toBe(saved);
    }),
  );

  it.effect("never flushes an ended session's inbox when the screen closes right after", () =>
    Effect.gen(function* () {
      for (const successor of [undefined, "p-ben"]) {
        const rows = new Map<string, string>();
        const views = yield* Queue.unbounded<AvalonSynced<AvalonInboxState>>();
        const provide = yield* provider(
          yield* SubscriptionRef.make<Option.Option<RpcSession>>(
            Option.some(
              fakeSession({
                chat: () => Stream.never,
                inbox: Stream.make({
                  _tag: "snapshot",
                  chats: [summary("c1")],
                  waiting: [],
                  cursor: null,
                } as unknown as AvalonChatListEvent).pipe(Stream.concat(Stream.never)),
              }),
            ),
          ),
          rows,
        );
        const ends = createAvalonSessionEnds();
        // The screen stalls after the first view, so the end never reaches the stream itself.
        const fiber = yield* avalonInboxStream({}, ends).pipe(
          Stream.runForEach((view) => Queue.offer(views, view).pipe(Effect.andThen(Effect.never))),
          provide,
          Effect.forkChild,
        );
        expect((yield* Queue.take(views)).value.chats).toHaveLength(1);
        void ends.end(environmentId, "sign_out", successor);
        yield* Fiber.interrupt(fiber);
        yield* TestClock.adjust(2000);
        expect(rows.has(inboxRowKey)).toBe(false);
      }
    }),
  );

  it.effect("waits out Avalon turned off and resubscribes both streams on the next session", () =>
    Effect.gen(function* () {
      const subscribed = yield* Queue.unbounded<AvalonChatSubscribeInput>();
      const chatViews = yield* Queue.unbounded<AvalonSynced<AvalonChatState>>();
      const inboxViews = yield* Queue.unbounded<AvalonSynced<AvalonInboxState>>();
      // Avalon turns off after the chat has gone live.
      const avalonOff = fakeSession({
        chat: (input) =>
          Stream.fromEffect(Queue.offer(subscribed, input)).pipe(
            Stream.drain,
            Stream.concat(
              Stream.make({
                _tag: "backlog",
                messages: [message(1)],
                widgets: [],
                lastSeq: 1,
                lastChangeSeq: 3,
              } as unknown as AvalonChatStreamEvent),
            ),
            Stream.concat(Stream.fail(avalonError("disabled"))),
          ),
        inbox: Stream.fail(avalonError("disabled")),
      });
      const activeSession = yield* SubscriptionRef.make<Option.Option<RpcSession>>(
        Option.some(avalonOff),
      );
      const provide = yield* provider(activeSession, new Map());
      const chatFiber = yield* makeAvalonChatStream(() => Effect.never)({ chatId }).pipe(
        Stream.runForEach((view) => Queue.offer(chatViews, view)),
        provide,
        Effect.forkChild,
      );
      const inboxFiber = yield* avalonInboxStream({}).pipe(
        Stream.runForEach((view) => Queue.offer(inboxViews, view)),
        provide,
        Effect.forkChild,
      );
      expect(yield* Queue.take(subscribed)).toEqual({ chatId, acceptEvents });
      expect((yield* Queue.take(chatViews)).value.contiguousSeq).toBe(1);
      expect((yield* Queue.take(chatViews)).value.closed).toBe("disabled");

      // The host goes down: its turned-off answer goes with it, and the feed shows as cached.
      yield* SubscriptionRef.set(activeSession, Option.none());
      expect(yield* Queue.take(chatViews)).toMatchObject({
        live: false,
        value: { closed: null, contiguousSeq: 1 },
      });

      // The host restarts with Avalon: a backlog that changes nothing still reopens the chat.
      yield* SubscriptionRef.set(
        activeSession,
        Option.some(
          fakeSession({
            chat: (input) =>
              Stream.fromEffect(Queue.offer(subscribed, input)).pipe(
                Stream.drain,
                Stream.concat(
                  Stream.make({
                    _tag: "backlog",
                    messages: [],
                    widgets: [],
                    lastSeq: 1,
                    lastChangeSeq: 3,
                  } as unknown as AvalonChatStreamEvent),
                ),
                // Without a reopen view for the backlog, this message's view would come first.
                Stream.concat(
                  Stream.make({ _tag: "message", message: message(2) } as AvalonChatStreamEvent),
                ),
                Stream.concat(Stream.never),
              ),
            inbox: Stream.make({
              _tag: "snapshot",
              chats: [summary("c1")],
              waiting: [],
              cursor: null,
            } as unknown as AvalonChatListEvent).pipe(Stream.concat(Stream.never)),
          }),
        ),
      );
      expect(yield* Queue.take(subscribed)).toEqual({
        chatId,
        afterSeq: 1,
        afterChangeSeq: 3,
        acceptEvents,
      });
      expect(yield* Queue.take(chatViews)).toMatchObject({
        live: true,
        value: { closed: null, contiguousSeq: 1 },
      });
      expect((yield* Queue.take(chatViews)).value.contiguousSeq).toBe(2);
      expect((yield* Queue.take(inboxViews)).value.chats.map((c) => c.chatId)).toEqual(["c1"]);
      yield* Fiber.interrupt(chatFiber);
      yield* Fiber.interrupt(inboxFiber);
    }),
  );

  it.effect("re-probes a known Avalon host through unavailable, and fails at once for others", () =>
    Effect.gen(function* () {
      const attempts = yield* Queue.unbounded<number>();
      let calls = 0;
      const probe = Effect.suspend(() => {
        calls += 1;
        return Queue.offer(attempts, calls).pipe(
          Effect.andThen(
            calls <= 2 ? Effect.fail(avalonError("unavailable")) : Effect.succeed("orgs" as const),
          ),
        );
      });
      const known = yield* retryAvalonProbe(probe, () => true).pipe(Effect.forkChild);
      expect(yield* Queue.take(attempts)).toBe(1);
      yield* TestClock.adjust(1000);
      expect(yield* Queue.take(attempts)).toBe(2);
      yield* TestClock.adjust(1999);
      expect(yield* Queue.size(attempts)).toBe(0);
      yield* TestClock.adjust(1);
      expect(yield* Queue.take(attempts)).toBe(3);
      expect(yield* Fiber.join(known)).toBe("orgs");

      calls = 0;
      const unknown = yield* retryAvalonProbe(probe, () => false).pipe(Effect.flip);
      expect(unknown.reason).toBe("unavailable");
      expect(calls).toBe(1);

      // `disabled` is final even on a known host.
      const off = yield* retryAvalonProbe(
        Effect.suspend(() => {
          calls += 1;
          return Effect.fail(avalonError("disabled"));
        }),
        () => true,
      ).pipe(Effect.flip);
      expect(off.reason).toBe("disabled");
      expect(calls).toBe(2);
    }),
  );

  it.effect("resumes from both cursors across sessions and drops a left chat", () =>
    Effect.gen(function* () {
      const rows = new Map<string, string>();
      rows.set(
        chatRowKey,
        encodeCachedChat({
          chat: {
            messages: [message(1), message(2)],
            widgets: [],
            reactions: [],
            contiguousSeq: 2,
            changeSeq: 7,
            drafts: [],
            presence: [],
            reads: {},
            readSeq: null,
            memberChanges: 0,
            needsHistoryReload: false,
            clearedSeq: 0,
            left: false,
            closed: null,
          },
          savedAt: "cached-at",
        }),
      );

      const subscribed = yield* Queue.unbounded<AvalonChatSubscribeInput>();
      const historyReads = yield* Queue.unbounded<AvalonChatHistoryInput>();
      const firstChat = yield* Queue.unbounded<AvalonChatStreamEvent>();
      const secondChat = yield* Queue.unbounded<AvalonChatStreamEvent>();
      const firstInbox = yield* Queue.unbounded<AvalonChatListEvent>();
      const chatViews = yield* Queue.unbounded<AvalonSynced<AvalonChatState>>();
      const inboxViews = yield* Queue.unbounded<AvalonSynced<AvalonInboxState>>();
      const session = (
        events: Queue.Queue<AvalonChatStreamEvent>,
        inbox: Stream.Stream<AvalonChatListEvent>,
      ) =>
        fakeSession({
          chat: (input) =>
            Stream.fromEffect(Queue.offer(subscribed, input)).pipe(
              Stream.drain,
              Stream.concat(Stream.fromQueue(events)),
            ),
          inbox,
        });

      const activeSession = yield* SubscriptionRef.make<Option.Option<RpcSession>>(
        Option.some(session(firstChat, Stream.fromQueue(firstInbox))),
      );
      const provide = yield* provider(activeSession, rows);

      const inboxFiber = yield* avalonInboxStream({}).pipe(
        Stream.runForEach((view) => Queue.offer(inboxViews, view)),
        provide,
        Effect.forkChild,
      );
      yield* Queue.offer(firstInbox, {
        _tag: "snapshot",
        chats: [summary("c1"), summary("c2")],
        waiting: [],
        cursor: null,
      } as unknown as AvalonChatListEvent);
      expect((yield* Queue.take(inboxViews)).value.chats.map((c) => c.chatId)).toEqual([
        "c1",
        "c2",
      ]);

      const readHistory = (input: AvalonChatHistoryInput) =>
        Queue.offer(historyReads, input).pipe(
          Effect.as({ messages: [message(2, "edited offline")], widgets: [], hasMore: false }),
        );
      const chatFiber = yield* makeAvalonChatStream(readHistory)({ chatId }).pipe(
        Stream.runForEach((view) => Queue.offer(chatViews, view)),
        provide,
        Effect.forkChild,
      );

      const cachedView = yield* Queue.take(chatViews);
      expect(cachedView).toMatchObject({ live: false, savedAt: "cached-at" });
      expect(cachedView.value.messages.map((m) => m.seq)).toEqual([1, 2]);
      expect(yield* Queue.take(subscribed)).toEqual({
        chatId,
        afterSeq: 2,
        afterChangeSeq: 7,
        acceptEvents,
      });

      // The backlog carries the offline edit itself; no history page is re-read for it.
      yield* Queue.offer(firstChat, {
        _tag: "backlog",
        messages: [message(2, "edited offline"), message(3)],
        widgets: [],
        lastSeq: 3,
        lastChangeSeq: 11,
      } as unknown as AvalonChatStreamEvent);
      const resumed = (yield* Queue.take(chatViews)).value;
      expect(resumed).toMatchObject({ contiguousSeq: 3, changeSeq: 11 });
      expect(resumed.messages.map((m) => m.body)).toEqual([
        "message 1",
        "edited offline",
        "message 3",
      ]);

      yield* SubscriptionRef.set(activeSession, Option.some(session(secondChat, Stream.never)));
      expect(yield* Queue.take(subscribed)).toEqual({
        chatId,
        afterSeq: 3,
        afterChangeSeq: 11,
        acceptEvents,
      });
      expect(yield* Queue.size(historyReads)).toBe(0);

      yield* Queue.offer(secondChat, leftEvent);
      expect((yield* Queue.take(chatViews)).value.left).toBe(true);
      yield* Fiber.join(chatFiber);
      expect(rows.has(chatRowKey)).toBe(false);

      expect((yield* Queue.take(inboxViews)).value.chats.map((c) => c.chatId)).toEqual(["c2"]);
      yield* Fiber.interrupt(inboxFiber);
    }),
  );
  it.effect("forgets a cleared chat's cached messages when it comes back to it", () =>
    Effect.gen(function* () {
      const cached = {
        messages: [message(1), message(2)],
        widgets: [],
        reactions: [],
        contiguousSeq: 2,
        changeSeq: 7,
        drafts: [],
        presence: [],
        reads: {},
        readSeq: null,
        memberChanges: 0,
        needsHistoryReload: false,
        clearedSeq: 0,
        left: false,
        closed: null,
      };
      const rows = new Map([
        [chatRowKey, encodeCachedChat({ chat: cached, savedAt: "cached-at" })],
      ]);
      const events = yield* Queue.unbounded<AvalonChatStreamEvent>();
      const views = yield* Queue.unbounded<AvalonSynced<AvalonChatState>>();
      const provide = yield* provider(
        yield* SubscriptionRef.make<Option.Option<RpcSession>>(
          Option.some(fakeSession({ chat: () => Stream.fromQueue(events), inbox: Stream.never })),
        ),
        rows,
      );
      // Its own ledger: an earlier test revoked this chat in the shared one.
      const fiber = yield* makeAvalonChatStream(
        () => Effect.succeed({ messages: [], widgets: [], hasMore: false }),
        undefined,
        createAvalonSessionEnds(),
      )({ chatId }).pipe(
        Stream.runForEach((view) => Queue.offer(views, view)),
        provide,
        Effect.forkChild,
      );
      expect((yield* Queue.take(views)).value.messages).toHaveLength(2);
      // Cleared while this device was away: the host answers its old cursor with a reset.
      yield* Queue.offer(events, { _tag: "reset", lastSeq: 2, lastChangeSeq: 9, cleared: true });
      expect((yield* Queue.take(views)).value).toMatchObject({ messages: [], changeSeq: 9 });
      expect((yield* Queue.take(views)).value.needsHistoryReload).toBe(false);
      // Closing the stream writes what it holds: the next open starts from the empty chat.
      yield* Fiber.interrupt(fiber);
      expect(decodeCachedChat(rows.get(chatRowKey) ?? "").chat).toMatchObject({
        messages: [],
        contiguousSeq: 2,
        changeSeq: 9,
      });
    }),
  );

  it.effect("replays a cached ask only after reconnect, but caches it after a wordless end", () =>
    Effect.gen(function* () {
      const rows = new Map<string, string>();
      const events = yield* Queue.unbounded<AvalonChatStreamEvent>();
      const views = yield* Queue.unbounded<AvalonSynced<AvalonChatState>>();
      const subs = yield* Queue.unbounded<AvalonChatSubscribeInput>();
      const provide = yield* provider(
        yield* SubscriptionRef.make<Option.Option<RpcSession>>(
          Option.some(
            fakeSession({
              chat: (input) =>
                Stream.fromQueue(events).pipe(Stream.onStart(Queue.offer(subs, input))),
              inbox: Stream.never,
            }),
          ),
        ),
        rows,
      );
      const watch = makeAvalonChatStream(() => Effect.die("Unexpected history request"))({
        chatId,
      }).pipe(
        Stream.runForEach((view) => Queue.offer(views, view)),
        provide,
        Effect.forkChild,
      );
      const agentId = AvalonAgentId.make("lead");
      const wakeupId = AvalonWakeupId.make("tidewater-turn");
      const ask: AvalonMessage = {
        ...message(2, ""),
        ordinaryTurnAsk: true,
        sourceWakeupId: wakeupId,
        widgetId: AvalonWidgetId.make("choice:m2"),
        author: {
          _tag: "agent",
          agentId,
          threadId: ThreadId.make("thread"),
          memberId: AvalonMemberId.make("lead-member"),
          ownerPersonId: AvalonPersonId.make("rhea"),
        },
      };
      const presence = {
        agentId,
        wakeupId,
        state: "working",
        label: null,
        startedAt: at,
        since: at,
      } as const;
      const first = yield* watch;
      expect(yield* Queue.take(subs)).toEqual({ chatId, acceptEvents });
      yield* Queue.offer(events, {
        _tag: "backlog",
        messages: [message(1), ask],
        widgets: [],
        lastSeq: 2,
        lastChangeSeq: 5,
        presence: [presence],
      });
      expect((yield* Queue.take(views)).value.messages).toHaveLength(2);
      yield* Fiber.interrupt(first);
      const cached = () => decodeCachedChat(rows.get(chatRowKey) ?? "").chat;
      expect(cached()).toMatchObject({ messages: [message(1)], contiguousSeq: 1 });
      const reopened = yield* watch;
      expect((yield* Queue.take(views)).value.messages).toHaveLength(1);
      expect(yield* Queue.take(subs)).toEqual({
        chatId,
        afterSeq: 1,
        afterChangeSeq: 5,
        acceptEvents,
      });
      yield* Queue.offer(events, {
        _tag: "backlog",
        messages: [ask],
        widgets: [],
        lastSeq: 2,
        lastChangeSeq: 5,
        presence: [presence],
      });
      expect((yield* Queue.take(views)).value.presence).toEqual([presence]);
      yield* Queue.offer(events, { _tag: "presence", agentId, presence: null });
      expect((yield* Queue.take(views)).value.presence).toEqual([]);
      yield* Fiber.interrupt(reopened);
      expect(cached()).toMatchObject({ messages: [message(1), ask], contiguousSeq: 2 });
    }),
  );

  it.effect("keeps only the viewer’s waiting rows and no live wake-ups in the offline inbox", () =>
    Effect.gen(function* () {
      const row = (waitingId: string, personId: string) =>
        ({
          waitingId,
          orgId: "org",
          personId,
          chatId,
          messageId: null,
          widgetId: null,
          reason: "question",
          createdAt: at,
          resolvedAt: null,
          resolution: null,
        }) as AvalonWaitingItem;
      const turn = { agentId: AvalonAgentId.make("chief"), wakeupId: AvalonWakeupId.make("w1") };
      const own = { ...row("w-own", "meera"), ordinaryTurnAsk: turn };
      const chats = [{ ...summary("c1"), activeWakeups: [turn] }];
      const owners = {
        ...row("w-rhea", "rhea"),
        waitsFor: { personId: "rhea", name: "Rhea Rao" },
      } as AvalonWaitingItem;
      const ids = (inbox: AvalonInboxState) => inbox.waiting.map((item) => item.waitingId);
      // A cache an older build saved with the owner's row in it shows her own row only.
      const rows = new Map([
        [
          inboxRowKey,
          encodeCachedInbox({
            inbox: { chats, waiting: [own, owners] },
            savedAt: at,
          }),
        ],
      ]);
      const inbox = yield* Queue.unbounded<AvalonChatListEvent>();
      const views = yield* Queue.unbounded<AvalonSynced<AvalonInboxState>>();
      const activeSession = yield* SubscriptionRef.make<Option.Option<RpcSession>>(
        Option.some(fakeSession({ chat: () => Stream.never, inbox: Stream.fromQueue(inbox) })),
      );
      const provide = yield* provider(activeSession, rows);
      const fiber = yield* avalonInboxStream({}).pipe(
        Stream.runForEach((view) => Queue.offer(views, view)),
        provide,
        Effect.forkChild,
      );
      const cached = yield* Queue.take(views);
      expect([cached.live, ids(cached.value)]).toEqual([false, ["w-own"]]);
      expect(cached.value.chats[0]?.activeWakeups).toBeUndefined();
      yield* Queue.offer(inbox, { _tag: "snapshot", chats, waiting: [own, owners], cursor: null });
      const live = (yield* Queue.take(views)).value;
      expect(ids(live)).toEqual(["w-own", "w-rhea"]);
      expect(live.chats[0]?.activeWakeups).toEqual([turn]);
      yield* Fiber.interrupt(fiber);
      const saved = decodeCachedInbox(rows.get(inboxRowKey) ?? "").inbox;
      expect(saved.waiting).toEqual([own]);
      expect(saved.chats[0]?.activeWakeups).toBeUndefined();
    }),
  );

  it.effect("a rejected session clears the inbox cache and stops an in-flight retry", () =>
    Effect.gen(function* () {
      const rows = new Map([
        [
          inboxRowKey,
          encodeCachedInbox({ inbox: { chats: [summary("c1")], waiting: [] }, savedAt: at }),
        ],
      ]);
      const retrying = yield* Deferred.make<void>();
      let attempts = 0;
      const session = fakeSession({
        chat: () => Stream.never,
        inbox: Stream.unwrap(
          Effect.sync(() => attempts++).pipe(
            Effect.andThen(Deferred.succeed(retrying, undefined)),
            Effect.as(Stream.fail(avalonError("unavailable"))),
          ),
        ),
      });
      const state = yield* SubscriptionRef.make<SupervisorConnectionState>(
        AVAILABLE_CONNECTION_STATE,
      );
      const provide = yield* provider(
        yield* SubscriptionRef.make(Option.some(session)),
        rows,
        state,
      );
      const viewing = yield* avalonInboxStream({}).pipe(
        Stream.runCollect,
        provide,
        Effect.forkChild,
      );
      yield* Deferred.await(retrying);

      yield* SubscriptionRef.set(state, {
        ...AVAILABLE_CONNECTION_STATE,
        phase: "blocked",
        lastFailure: new ConnectionBlockedError({
          reason: "authentication",
          detail: "The host rejected this session.",
          hop: "server",
          sessionCredentialRejected: true,
        }),
      });
      yield* TestClock.adjust(30_000);
      expect(attempts).toBe(1);
      const ended = {
        access: "ended",
        value: { chats: [], waiting: [] },
        live: false,
        savedAt: null,
      };
      expect(yield* Fiber.await(viewing)).toMatchObject({
        _tag: "Success",
        value: [{ value: { chats: [summary("c1")] }, live: false }, ended],
      });
      expect(rows.has(inboxRowKey)).toBe(false);
      expect(
        yield* avalonInboxStream({}).pipe(Stream.runCollect, provide, Effect.exit),
      ).toMatchObject({
        _tag: "Success",
        value: [ended],
      });
      expect(attempts).toBe(1);
    }),
  );

  it.effect("reads the open chat again when the viewer's access moves, so a lost link goes", () =>
    Effect.gen(function* () {
      const linked = { ...message(1), links: [{ text: "INV-1" }] } as unknown as AvalonMessage;
      const events = yield* Queue.unbounded<AvalonChatStreamEvent>();
      const moves = yield* Queue.unbounded<string>();
      const views = yield* Queue.unbounded<AvalonSynced<AvalonChatState>>();
      let page = linked;
      const provide = yield* provider(
        yield* SubscriptionRef.make<Option.Option<RpcSession>>(
          Option.some(fakeSession({ chat: () => Stream.fromQueue(events), inbox: Stream.never })),
        ),
        new Map(),
      );
      yield* makeAvalonChatStream(
        () => Effect.sync(() => ({ messages: [page], widgets: [], hasMore: false })),
        () => Stream.fromQueue(moves),
      )({ chatId }).pipe(
        Stream.runForEach((view) => Queue.offer(views, view)),
        provide,
        Effect.forkChild,
      );
      // The revision held when the chat opens moves nothing.
      yield* Queue.offer(moves, "0");
      yield* Queue.offer(events, { _tag: "message", message: linked } as AvalonChatStreamEvent);
      expect((yield* Queue.take(views)).value.messages[0]?.links).toHaveLength(1);
      page = message(1);
      yield* Queue.offer(moves, "1");
      expect((yield* Queue.take(views)).value.messages[0]?.links).toBeUndefined();
    }),
  );

  it.effect(
    "a changed access stamp re-reads a chat's links once; an equal or absent one reads nothing",
    () =>
      Effect.gen(function* () {
        const linked = {
          ...message(1),
          links: [
            { text: "INV-8", to: { _tag: "record", key: "INV-8", kind: "entry" }, note: null },
          ],
        } as unknown as AvalonMessage;
        const cachedChat = (chat: AvalonChatState, accessStamp?: string) =>
          encodeCachedChat({
            chat,
            savedAt: "cached-at",
            ...(accessStamp === undefined ? {} : { accessStamp }),
          });
        const rows = new Map<string, string>();
        rows.set(
          chatRowKey,
          cachedChat(
            {
              messages: [linked],
              widgets: [],
              reactions: [],
              contiguousSeq: 1,
              changeSeq: 4,
              drafts: [],
              presence: [],
              reads: {},
              readSeq: null,
              memberChanges: 0,
              needsHistoryReload: false,
              clearedSeq: 0,
              left: false,
              closed: null,
            },
            "A",
          ),
        );
        let reads = 0;
        const readHistory = () =>
          Effect.sync(() => {
            reads += 1;
            return { messages: [message(1)], widgets: [], hasMore: false };
          });
        const stored = () => decodeCachedChat(rows.get(chatRowKey) ?? "");
        // Opens the chat, answers its first backlog, closes it so the cache is written: the reads.
        const open = Effect.fnUntraced(function* (accessStamp?: string) {
          const events = yield* Queue.unbounded<AvalonChatStreamEvent>();
          const views = yield* Queue.unbounded<AvalonSynced<AvalonChatState>>();
          const provide = yield* provider(
            yield* SubscriptionRef.make<Option.Option<RpcSession>>(
              Option.some(
                fakeSession({ chat: () => Stream.fromQueue(events), inbox: Stream.never }),
              ),
            ),
            rows,
          );
          const fiber = yield* makeAvalonChatStream(readHistory)({ chatId }).pipe(
            Stream.runForEach((view) => Queue.offer(views, view)),
            provide,
            Effect.forkChild,
          );
          expect((yield* Queue.take(views)).live).toBe(false);
          yield* Queue.offer(events, {
            _tag: "backlog",
            messages: [],
            widgets: [],
            lastSeq: 1,
            lastChangeSeq: 4,
            ...(accessStamp === undefined ? {} : { accessStamp }),
          } as unknown as AvalonChatStreamEvent);
          // The backlog's view is emitted after any page it asked for was read.
          expect((yield* Queue.take(views)).live).toBe(true);
          yield* Fiber.interrupt(fiber);
          const read = reads;
          reads = 0;
          return read;
        });

        expect(yield* open("B")).toBe(1);
        expect(stored().accessStamp).toBe("B");
        expect(stored().chat.messages[0]?.links).toBeUndefined();
        expect(yield* open("B")).toBe(0);
        expect(yield* open()).toBe(0);
        expect(stored().accessStamp).toBe("B");

        // A cache written by an older build has no stamp: this one is kept, nothing is read.
        rows.set(chatRowKey, cachedChat({ ...stored().chat, messages: [linked] }));
        expect(yield* open("C")).toBe(0);
        expect(stored().accessStamp).toBe("C");
        expect(stored().chat.messages[0]?.links).toHaveLength(1);
      }),
  );

  it.effect("rereads the leads when a group starts or stops working", () =>
    Effect.gen(function* () {
      const provide = yield* provider(
        yield* SubscriptionRef.make<Option.Option<RpcSession>>(Option.none()),
        new Map(),
      );
      const group = (working: boolean) =>
        ({ ...summary("launch-group"), kind: "team_group", working }) as AvalonChatSummary;
      const view = (...chats: ReadonlyArray<AvalonChatSummary>) =>
        ({ value: { chats } }) as unknown as AvalonSynced<AvalonInboxState>;
      const rereads: Array<ReadonlyArray<string>> = [];
      yield* Stream.fromIterable([
        view(summary("d1"), group(false)),
        view(summary("d1"), group(true)),
        view(summary("d1"), group(true)),
        view(summary("d1"), group(false)),
      ]).pipe(
        onAvalonDirectChatsChange((_environmentId, orgIds) => void rereads.push(orgIds)),
        Stream.runDrain,
        provide,
      );
      expect(rereads).toEqual([["org"], ["org"]]);
    }),
  );

  describe("local clearUpdates flip", () => {
    const viewer = {
      personId: "rhea" as AvalonPersonId,
      agentNames: new Map([["chief", "Chief of staff"]]),
    };
    const turn1 = "turn-1" as AvalonWakeupId;
    const turn2 = "turn-2" as AvalonWakeupId;
    const humanAsk = (seq: number, body: string): AvalonMessage =>
      ({
        ...message(seq, body),
        author: { _tag: "human", personId: "rhea", memberId: "m-rhea" },
      }) as unknown as AvalonMessage;
    const agentLine = (
      seq: number,
      body: string,
      sourceWakeupId: AvalonWakeupId,
      progress?: true,
    ): AvalonMessage =>
      ({
        ...message(seq, body),
        author: {
          _tag: "agent",
          agentId: "chief",
          memberId: "m-chief",
          ownerPersonId: "rhea",
          threadId: "t1",
        },
        authorRole: "member",
        sourceWakeupId,
        ...(progress === true ? { progress: true as const } : {}),
      }) as unknown as AvalonMessage;
    const visibleKeys = (state: AvalonChatState) =>
      buildAvalonFeedRows(state.messages, viewer, undefined, [], state.clearUpdates)
        .filter((row) => row.type === "message")
        .map((row) => row.key);

    const ask1 = humanAsk(1, "Go through every unpaid invoice.");
    const update1 = agentLine(2, "Reading the unpaid invoices now.", turn1, true);
    const reply1 = agentLine(3, "Two invoices are unpaid.", turn1);
    const ask2 = humanAsk(4, "Now check open tasks.");
    const update2 = agentLine(5, "Reading the open tasks now.", turn2, true);
    const reply2 = agentLine(6, "Three tasks are late.", turn2);

    it.effect.each([
      {
        name: "flip on with a finished turn's updates showing",
        initialClearUpdates: false,
        initialMessages: [ask1, update1, reply1],
        flipTo: true,
        saveOk: true,
        expectedBefore: ["m1", "m2", "m3"],
        expectedAfterFlip: ["m1", "m3"],
        laterMessages: [] as ReadonlyArray<AvalonMessage>,
        expectedAfterLater: ["m1", "m3"],
        expectedClearUpdates: true,
      },
      {
        name: "flip on mid-turn",
        initialClearUpdates: false,
        initialMessages: [ask1, update1],
        flipTo: true,
        saveOk: true,
        expectedBefore: ["m1", "m2"],
        expectedAfterFlip: ["m1", "m2"],
        laterMessages: [reply1],
        expectedAfterLater: ["m1", "m3"],
        expectedClearUpdates: true,
      },
      {
        name: "flip off",
        initialClearUpdates: true,
        initialMessages: [ask1, update1, reply1],
        flipTo: false,
        saveOk: true,
        expectedBefore: ["m1", "m3"],
        expectedAfterFlip: ["m1", "m2", "m3"],
        laterMessages: [ask2, update2, reply2],
        expectedAfterLater: ["m1", "m2", "m3", "m4", "m5", "m6"],
        expectedClearUpdates: false,
      },
      {
        name: "save fails",
        initialClearUpdates: false,
        initialMessages: [ask1, update1, reply1],
        flipTo: true,
        saveOk: false,
        expectedBefore: ["m1", "m2", "m3"],
        expectedAfterFlip: null,
        laterMessages: [ask2, update2, reply2],
        expectedAfterLater: ["m1", "m2", "m3", "m4", "m5", "m6"],
        expectedClearUpdates: false,
      },
    ])(
      "$name",
      ({
        initialClearUpdates,
        initialMessages,
        flipTo,
        saveOk,
        expectedBefore,
        expectedAfterFlip,
        laterMessages,
        expectedAfterLater,
        expectedClearUpdates,
      }) =>
        Effect.gen(function* () {
          const events = yield* Queue.unbounded<AvalonChatStreamEvent>();
          const views = yield* Queue.unbounded<AvalonSynced<AvalonChatState>>();
          const rows = new Map<string, string>();
          const provide = yield* provider(
            yield* SubscriptionRef.make<Option.Option<RpcSession>>(
              Option.some(
                fakeSession({ chat: () => Stream.fromQueue(events), inbox: Stream.never }),
              ),
            ),
            rows,
          );
          const fiber = yield* makeAvalonChatStream(() => Effect.never)({ chatId }).pipe(
            Stream.runForEach((view) => Queue.offer(views, view)),
            provide,
            Effect.forkChild,
          );
          yield* Queue.offer(events, {
            _tag: "backlog",
            messages: initialMessages,
            widgets: [],
            lastSeq: initialMessages.at(-1)?.seq ?? 0,
            lastChangeSeq: initialMessages.at(-1)?.seq ?? 0,
            clearUpdates: initialClearUpdates,
          } as unknown as AvalonChatStreamEvent);
          const opened = (yield* Queue.take(views)).value;
          expect(visibleKeys(opened)).toEqual(expectedBefore);

          const saved = yield* Effect.promise(() =>
            applyAvalonClearUpdatesSave(environmentId, flipTo, () => Promise.resolve(saveOk)),
          );
          expect(saved).toBe(saveOk);

          let latest = opened;
          if (expectedAfterFlip !== null) {
            latest = (yield* Queue.take(views)).value;
            expect(latest.clearUpdates).toBe(expectedClearUpdates);
            expect(visibleKeys(latest)).toEqual(expectedAfterFlip);
          } else {
            expect(yield* Queue.size(views)).toBe(0);
          }

          for (const incoming of laterMessages) {
            yield* Queue.offer(events, { _tag: "message", message: incoming });
            latest = (yield* Queue.take(views)).value;
          }
          expect(latest.clearUpdates).toBe(expectedClearUpdates);
          expect(visibleKeys(latest)).toEqual(expectedAfterLater);

          yield* Fiber.interrupt(fiber);
          if (saveOk) {
            expect(decodeCachedChat(rows.get(chatRowKey) ?? "").chat.clearUpdates).toBe(
              expectedClearUpdates,
            );
          }
        }),
    );

    it.effect("applies a saved flip to every open chat on that host only", () =>
      Effect.gen(function* () {
        const secondChatId = "c2" as AvalonChatId;
        const events1 = yield* Queue.unbounded<AvalonChatStreamEvent>();
        const events2 = yield* Queue.unbounded<AvalonChatStreamEvent>();
        const views1 = yield* Queue.unbounded<AvalonSynced<AvalonChatState>>();
        const views2 = yield* Queue.unbounded<AvalonSynced<AvalonChatState>>();
        const provide = yield* provider(
          yield* SubscriptionRef.make<Option.Option<RpcSession>>(
            Option.some(
              fakeSession({
                chat: (input) => Stream.fromQueue(input.chatId === chatId ? events1 : events2),
                inbox: Stream.never,
              }),
            ),
          ),
          new Map(),
        );
        const f1 = yield* makeAvalonChatStream(() => Effect.never)({ chatId }).pipe(
          Stream.runForEach((view) => Queue.offer(views1, view)),
          provide,
          Effect.forkChild,
        );
        const f2 = yield* makeAvalonChatStream(() => Effect.never)({ chatId: secondChatId }).pipe(
          Stream.runForEach((view) => Queue.offer(views2, view)),
          provide,
          Effect.forkChild,
        );
        const init: AvalonChatStreamEvent = {
          _tag: "backlog",
          messages: [ask1, update1, reply1],
          widgets: [],
          lastSeq: 3,
          lastChangeSeq: 3,
          clearUpdates: false,
        } as unknown as AvalonChatStreamEvent;
        yield* Queue.offer(events1, init);
        yield* Queue.offer(events2, init);
        expect((yield* Queue.take(views1)).value.clearUpdates).toBe(false);
        expect((yield* Queue.take(views2)).value.clearUpdates).toBe(false);

        // A flip on another host changes neither open chat.
        yield* Effect.promise(() =>
          applyAvalonClearUpdatesSave(EnvironmentId.make("other-host"), true, () =>
            Promise.resolve(true),
          ),
        );
        expect([yield* Queue.size(views1), yield* Queue.size(views2)]).toEqual([0, 0]);

        // A flip on this host updates both open chats at once.
        yield* Effect.promise(() =>
          applyAvalonClearUpdatesSave(environmentId, true, () => Promise.resolve(true)),
        );
        expect((yield* Queue.take(views1)).value.clearUpdates).toBe(true);
        expect((yield* Queue.take(views2)).value.clearUpdates).toBe(true);

        // A flip saved in another tab of this browser reaches the open chat too, for its host only.
        const otherTab = new BroadcastChannel("avalon-clear-updates");
        for (const host of ["other-host", environmentId]) {
          // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a BroadcastChannel has no target origin
          otherTab.postMessage({ environmentId: host, clearUpdates: false });
        }
        otherTab.close();
        expect((yield* Queue.take(views1)).value.clearUpdates).toBe(false);
        expect((yield* Queue.take(views2)).value.clearUpdates).toBe(false);
        expect([yield* Queue.size(views1), yield* Queue.size(views2)]).toEqual([0, 0]);
        yield* Fiber.interrupt(f1);
        yield* Fiber.interrupt(f2);
      }),
    );
  });
});
