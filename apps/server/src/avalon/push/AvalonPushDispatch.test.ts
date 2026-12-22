import { assert, it } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWakeupId,
  AvalonWidgetId,
  ThreadId,
  type AvalonMessage,
  type AvalonWidget,
  STORED_ID,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { AvalonChatHub, type AvalonChatHubEvent } from "../chat/AvalonChatHub.ts";
import * as Dispatch from "./AvalonPushDispatch.ts";
import { AvalonPushSender, type AvalonPushNotification } from "./AvalonPushSender.ts";
import type { AvalonPushSettled } from "./AvalonPushTopics.ts";

const orgId = AvalonOrgId.make("org_01");
const chatId = AvalonChatId.make("chat_dm");
const agentId = AvalonAgentId.make("lead_tech");
const owner = AvalonPersonId.make("h_owner");
const T = "2026-11-08T00:00:00.000Z";

const said = (messageId: string): AvalonMessage => ({
  orgId,
  chatId,
  messageId: AvalonMessageId.make(messageId),
  seq: 1,
  author: {
    _tag: "agent",
    agentId,
    memberId: AvalonMemberId.make("m_tech"),
    ownerPersonId: owner,
    threadId: ThreadId.make("thread-tech"),
  },
  authorRole: "member",
  kind: "text",
  body: "",
  intent: null,
  mentions: [],
  replyTo: null,
  widgetId: null,
  floorRunId: null,
  status: "posted",
  sentBy: null,
  createdAt: T,
  editedAt: null,
});

const card = (messageId: string): AvalonWidget => ({
  orgId,
  chatId,
  widgetId: AvalonWidgetId.make(`choice:${messageId}`),
  messageId: AvalonMessageId.make(messageId),
  widgetClass: "native",
  type: "choice",
  revision: 1,
  state: { question: "Merge PR #87 once CI passes?" },
  source: null,
  feed: null,
  awaiting: [owner],
  pinnedAt: null,
  closedAt: null,
  updatedAt: T,
});

const presence = (on: boolean, wakeupId: string | null = null): AvalonChatHubEvent => ({
  type: "presence.updated",
  orgId,
  chatId,
  agentId,
  presence: on
    ? {
        agentId,
        wakeupId: wakeupId === null ? null : AvalonWakeupId.make(wakeupId),
        state: "working",
        label: null,
        startedAt: T,
        since: T,
      }
    : null,
});

/** The dispatcher on a hub fed from `events`, asking a sender that records into `asked`. */
const dispatching = Effect.gen(function* () {
  const events = yield* Queue.unbounded<AvalonChatHubEvent>();
  const asked = yield* Queue.unbounded<AvalonPushNotification>();
  const settled = yield* Queue.unbounded<AvalonPushSettled>();
  const layer = Dispatch.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(AvalonChatHub)({ subscribeAll: Effect.succeed(Stream.fromQueue(events)) }),
        Layer.mock(AvalonPushSender)({
          status: "ready",
          statusFor: () => "ready",
          noteDecision: () => Effect.void,
          settle: (_, what) => Queue.offer(settled, what).pipe(Effect.asVoid),
          notify: (notification) =>
            Queue.offer(asked, notification).pipe(
              Effect.andThen(
                Effect.forkChild(
                  Effect.succeed({ status: "ready", sent: 0, suppressed: 0, failed: 0 } as const),
                ),
              ),
            ),
        }),
      ),
    ),
  );
  return { events, asked, settled, layer };
});

it.effect("a turn's card is sent when its turn ends, though its line went on to the next", () =>
  Effect.gen(function* () {
    const { events, asked, layer } = yield* dispatching;
    yield* Effect.gen(function* () {
      // The late task's turn asks, and its line passes straight to the next wake-up's.
      for (const event of [
        presence(true, "wk_late"),
        { type: "message.posted", orgId, message: said("msg_card") },
        { type: "widget.updated", orgId, widget: card("msg_card") },
        presence(true, "wk_plan"),
        { type: "message.posted", orgId, message: said("msg_plan") },
        presence(false),
      ] satisfies ReadonlyArray<AvalonChatHubEvent>)
        yield* Queue.offer(events, event);
      const got = [];
      for (let index = 0; index < 3; index++) got.push(yield* Queue.take(asked));
      assert.deepStrictEqual(got, [
        { _tag: "message", orgId, messageId: AvalonMessageId.make("msg_card") },
        // Covered by its own turn's words only: the plan's reply says nothing of it.
        {
          _tag: "widget",
          orgId,
          widgetId: AvalonWidgetId.make("choice:msg_card"),
          covered: [AvalonMessageId.make("msg_card")],
        },
        { _tag: "message", orgId, messageId: AvalonMessageId.make("msg_plan") },
      ]);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("a card a turn posts is announced after the turn, with the turn's words", () =>
  Effect.gen(function* () {
    const { events, asked, layer } = yield* dispatching;
    yield* Effect.gen(function* () {
      // The lead's turn posts a question card, then its reply; the card waits for the reply.
      for (const event of [
        presence(true),
        { type: "message.posted", orgId, message: said("msg_card") },
        { type: "widget.updated", orgId, widget: card("msg_card") },
        { type: "message.posted", orgId, message: said("msg_reply") },
        presence(false),
        // Outside a turn, a card is announced as it comes.
        { type: "message.posted", orgId, message: said("msg_later") },
        { type: "widget.updated", orgId, widget: card("msg_later") },
      ] satisfies ReadonlyArray<AvalonChatHubEvent>)
        yield* Queue.offer(events, event);
      const got = [];
      for (let index = 0; index < 5; index++) got.push(yield* Queue.take(asked));
      assert.deepStrictEqual(got, [
        { _tag: "message", orgId, messageId: AvalonMessageId.make("msg_card") },
        { _tag: "message", orgId, messageId: AvalonMessageId.make("msg_reply") },
        {
          _tag: "widget",
          orgId,
          widgetId: AvalonWidgetId.make("choice:msg_card"),
          covered: [AvalonMessageId.make("msg_card"), AvalonMessageId.make("msg_reply")],
        },
        { _tag: "message", orgId, messageId: AvalonMessageId.make("msg_later") },
        { _tag: "widget", orgId, widgetId: AvalonWidgetId.make("choice:msg_later") },
      ]);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("a trouble card rings once, by its message: its count going up rings no one", () =>
  Effect.gen(function* () {
    const { events, asked, layer } = yield* dispatching;
    const trouble = (revision: number, count: number): AvalonWidget => ({
      ...card("msg_trouble"),
      widgetId: AvalonWidgetId.make(`${STORED_ID.trouble}org_01:space:1`),
      type: "host_trouble",
      revision,
      state: { cause: "space", count },
      awaiting: [],
    });
    yield* Effect.gen(function* () {
      for (const event of [
        { type: "message.posted", orgId, message: said("msg_trouble") },
        { type: "widget.updated", orgId, widget: trouble(1, 1) },
        { type: "widget.updated", orgId, widget: trouble(2, 5) },
        { type: "widget.updated", orgId, widget: trouble(3, 10) },
        { type: "message.posted", orgId, message: said("msg_after") },
      ] satisfies ReadonlyArray<AvalonChatHubEvent>)
        yield* Queue.offer(events, event);
      const got = [yield* Queue.take(asked), yield* Queue.take(asked)];
      assert.deepStrictEqual(got, [
        { _tag: "message", orgId, messageId: AvalonMessageId.make("msg_trouble") },
        { _tag: "message", orgId, messageId: AvalonMessageId.make("msg_after") },
      ]);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("each commit that settles something asks to withdraw just what it settled", () =>
  Effect.gen(function* () {
    const { events, settled, layer } = yield* dispatching;
    yield* Effect.gen(function* () {
      const member = {
        orgId,
        chatId,
        memberId: AvalonMemberId.make("m_owner"),
        principal: { _tag: "person", personId: owner },
        role: "member",
        joinedAt: T,
        leftAt: T,
        mutedUntil: null,
      } as const;
      for (const event of [
        { type: "widget.updated", orgId, widget: card("msg_card") },
        // A redraw still waiting on her settles nothing; her answer does.
        { type: "widget.updated", orgId, widget: { ...card("msg_card"), revision: 2 } },
        { type: "widget.updated", orgId, widget: { ...card("msg_card"), awaiting: [] } },
        { type: "chat.cleared", orgId, chatId, lastSeq: 9, lastChangeSeq: 9 },
        { type: "member.removed", orgId, member },
        // An edit, still posted, settles nothing; a deletion does.
        { type: "message.changed", orgId, message: said("msg_edited") },
        { type: "message.changed", orgId, message: { ...said("msg_gone"), status: "deleted" } },
      ] satisfies ReadonlyArray<AvalonChatHubEvent>)
        yield* Queue.offer(events, event);
      const got = [];
      for (let index = 0; index < 4; index++) got.push(yield* Queue.take(settled));
      assert.deepStrictEqual(got, [
        { topics: ["w:choice:msg_card"], messageIds: [AvalonMessageId.make("msg_card")] },
        { chatId, topics: ["c:chat_dm"] },
        { chatId, topics: ["c:chat_dm"], personId: owner },
        { messageIds: [AvalonMessageId.make("msg_gone")], topics: ["c:chat_dm"] },
      ]);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("following tasks outlives one failed settle and a dropped feed", () =>
  Effect.gen(function* () {
    const settled = yield* Queue.unbounded<string>();
    const firstTried = yield* Deferred.make<void>();
    let subscriptions = 0;
    const changes = Stream.suspend((): Stream.Stream<{ readonly key?: string }, AvalonChatError> =>
      ++subscriptions === 1
        ? Stream.make({ key: "T-1" }, { key: "T-2" }).pipe(
            Stream.concat(
              Stream.fail(new AvalonChatError({ reason: "unavailable", message: "Invented." })),
            ),
          )
        : Stream.make({ key: "T-3" }).pipe(Stream.concat(Stream.never)),
    );
    yield* Dispatch.settleTasks(orgId, changes).pipe(
      Effect.provide(
        Layer.mock(AvalonPushSender)({
          status: "ready",
          statusFor: () => "ready",
          settle: (_, what) =>
            what.keys?.[0] === "task:T-1"
              ? Deferred.succeed(firstTried, undefined).pipe(
                  Effect.andThen(Effect.die("invented settle failure")),
                )
              : Queue.offer(settled, what.keys?.[0] ?? "").pipe(Effect.asVoid),
        }),
      ),
    );
    yield* Deferred.await(firstTried);
    yield* TestClock.adjust(1_000);
    assert.strictEqual(subscriptions, 2);
    assert.deepStrictEqual(
      [yield* Queue.take(settled), yield* Queue.take(settled)],
      ["task:T-2", "task:T-3"],
    );
  }),
);

it.effect("one event whose push dies doesn't stop the pushes after it", () =>
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<AvalonChatHubEvent>();
    const asked = yield* Queue.unbounded<AvalonPushNotification>();
    const layer = Dispatch.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(AvalonChatHub)({ subscribeAll: Effect.succeed(Stream.fromQueue(events)) }),
          Layer.mock(AvalonPushSender)({
            status: "ready",
            statusFor: () => "ready",
            noteDecision: () => Effect.void,
            settle: () => Effect.void,
            notify: (notification) =>
              notification._tag === "message" && notification.messageId === "msg_broken"
                ? Effect.die("invented push bug")
                : Queue.offer(asked, notification).pipe(
                    Effect.andThen(
                      Effect.forkChild(
                        Effect.succeed({
                          status: "ready",
                          sent: 0,
                          suppressed: 0,
                          failed: 0,
                        } as const),
                      ),
                    ),
                  ),
          }),
        ),
      ),
    );
    yield* Effect.gen(function* () {
      yield* Queue.offer(events, { type: "message.posted", orgId, message: said("msg_broken") });
      yield* Queue.offer(events, { type: "message.posted", orgId, message: said("msg_next") });
      assert.deepStrictEqual(yield* Queue.take(asked), {
        _tag: "message",
        orgId,
        messageId: AvalonMessageId.make("msg_next"),
      });
    }).pipe(Effect.provide(layer));
  }),
);
