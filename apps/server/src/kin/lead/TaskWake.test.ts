import { assert, it } from "@effect/vitest";
import {
  EventId,
  KinAgentId,
  type KinEvent,
  KinOrgId,
  MessageId,
  NodeId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { OrchestratorDomainEventStreamError } from "../../orchestration-v2/Orchestrator.ts";

import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as KinPersistence from "../persistence/KinPersistence.ts";
import { ownerOnlyWakeup } from "./Audience.testkit.ts";
import { KinEventQueue } from "./KinEventQueue.ts";
import * as TaskWake from "./TaskWake.ts";

const orgId = KinOrgId.make("org");
const agentId = KinAgentId.make("tech");
const leadThread = ThreadId.make("kin:tech");
const notice = MessageId.make("delegated-completion:1");

const run = (
  id: string,
  ordinal: number,
  userMessageId: string,
  status: OrchestrationV2Run["status"],
  extra: Partial<OrchestrationV2Run> = {},
) =>
  ({
    id: RunId.make(id),
    ordinal,
    userMessageId: MessageId.make(userMessageId),
    status,
    ...extra,
  }) as OrchestrationV2Run;
const message = (
  id: string,
  runId: string | null,
  threadId: ThreadId = leadThread,
): OrchestrationV2ConversationMessage =>
  ({
    id: MessageId.make(id),
    threadId,
    runId: runId === null ? null : RunId.make(runId),
    role: "user",
    createdAt: DateTime.makeUnsafe(0),
    delegatedCompletion: {
      parentRunId: RunId.make("delegating"),
      generation: 1,
      taskIds: [NodeId.make("task-1")],
    },
  }) as unknown as OrchestrationV2ConversationMessage;

it.each([
  ["T3's run for it is queued", [run("wake", 2, notice, "queued")], "live:wake"],
  [
    "a held queue never starts by itself",
    [run("wake", 2, notice, "queued", { queueHeld: true })],
    "missed",
  ],
  ["it already ran with no wake-up", [run("wake", 2, notice, "completed")], "missed"],
  [
    "a restart cut it off and T3 continued it",
    [
      run("wake", 2, notice, "interrupted"),
      run("again", 3, "restart:1", "running", { restartContinuationOfRunId: RunId.make("wake") }),
    ],
    "live:again",
  ],
])("a finished-task notice: %s", (_, runs, expected) => {
  const state = TaskWake.noticeState({ messages: [message(notice, runs[0]!.id)], runs }, notice);
  assert.strictEqual(state._tag === "live" ? `live:${state.run.id}` : state._tag, expected);
});

it("a notice T3 steered into a turn already going was seen there", () => {
  const runs = [run("turn", 1, "kin-wakeup:w1", "running")];
  assert.strictEqual(
    TaskWake.noticeState({ messages: [message(notice, "turn")], runs }, notice)._tag,
    "seen",
  );
});

it.effect("a lead thread's notice becomes one task.finished event for its chat; others none", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* ownerOnlyWakeup({ orgId, agentId, wakeupId: "w0" });
    // The turn whose run handed the task out, so its result answers whoever asked there.
    yield* sql`UPDATE kin_wakeups SET run_id = 'delegating' WHERE wakeup_id = 'w0'`;
    yield* sql`INSERT INTO kin_agent_threads (thread_id, org_id, agent_id, started_at)
        VALUES (${leadThread}, ${orgId}, ${agentId}, '2026-11-08T00:00:00.000Z')`;
    const enqueued: Array<KinEvent> = [];
    const records = {
      messages: [message(notice, "wake")],
      runs: [run("wake", 2, notice, "running")],
    };
    const wake = yield* TaskWake.make.pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.mock(KinEventQueue)({
            enqueue: (event) =>
              Effect.sync(() => {
                const duplicate = enqueued.some((seen) => seen.eventId === event.eventId);
                if (!duplicate) enqueued.push(event);
                return { event, duplicate };
              }),
          }),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadRecords: () => Effect.succeed(records as never),
          }),
        ),
      ),
    );
    yield* wake.enqueue(message(notice, "wake"));
    // T3 updates the message as its run moves; a restart rescans.
    yield* wake.enqueue(message(notice, "wake"));
    yield* wake.scan;
    yield* wake.enqueue(message("shared-notice", null, ThreadId.make("kin-shared:tech")));
    yield* wake.enqueue(message("ordinary-notice", null, ThreadId.make("thread-1")));
    assert.deepStrictEqual(
      enqueued.map((event): ReadonlyArray<unknown> | string =>
        event._tag === "task.finished"
          ? [
              event.threadId,
              event.messageId,
              event.taskIds,
              event.chatId,
              event.provenance._tag,
              event.askedIn,
            ]
          : event._tag,
      ),
      [[leadThread, notice, ["task-1"], "org:owner-chat", "system", ["w0"]]],
    );
  }).pipe(Effect.provide(KinPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect("resumes delivering task notices after the domain event stream fails", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* ownerOnlyWakeup({ orgId, agentId, wakeupId: "w0" });
    yield* sql`INSERT INTO kin_agent_threads (thread_id, org_id, agent_id, started_at)
        VALUES (${leadThread}, ${orgId}, ${agentId}, '2026-11-08T00:00:00.000Z')`;
    const first = yield* Deferred.make<void>();
    const delivered = yield* Deferred.make<KinEvent>();
    let subscriptions = 0;
    yield* Layer.build(
      TaskWake.layer.pipe(
        Layer.provideMerge(
          Layer.mock(KinEventQueue)({
            enqueue: (event) =>
              Deferred.succeed(delivered, event).pipe(Effect.as({ event, duplicate: false })),
          }),
        ),
        Layer.provide(
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadRecords: () => Effect.succeed({ messages: [], runs: [] } as never),
            streamDomainEvents: Stream.suspend(() =>
              ++subscriptions === 1
                ? Stream.fromEffect(
                    Deferred.succeed(first, undefined).pipe(
                      Effect.andThen(Effect.fail(new OrchestratorDomainEventStreamError({}))),
                    ),
                  )
                : Stream.make({
                    id: EventId.make("notice-event"),
                    threadId: leadThread,
                    occurredAt: DateTime.makeUnsafe(0),
                    type: "message.updated" as const,
                    payload: message(notice, "wake"),
                  }).pipe(Stream.concat(Stream.never)),
            ),
          }),
        ),
      ),
    );
    yield* Deferred.await(first);
    yield* TestClock.adjust(999);
    assert.strictEqual(subscriptions, 1);
    yield* TestClock.adjust(1);
    assert.strictEqual(subscriptions, 2);
    const event = yield* Deferred.await(delivered);
    if (event._tag !== "task.finished") assert.fail(`Unexpected event: ${event._tag}`);
    assert.deepStrictEqual([event.messageId, event.chatId], [notice, "org:owner-chat"]);
  }).pipe(Effect.provide(KinPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

const seedLead = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* ownerOnlyWakeup({ orgId, agentId, wakeupId: "w0" });
  yield* sql`INSERT INTO kin_agent_threads (thread_id, org_id, agent_id, started_at)
      VALUES (${leadThread}, ${orgId}, ${agentId}, '2026-11-08T00:00:00.000Z')`;
});
const updated = (id: string) => ({
  id: EventId.make(`event-${id}`),
  threadId: leadThread,
  occurredAt: DateTime.makeUnsafe(0),
  type: "message.updated" as const,
  payload: message(id, `run-${id}`),
});

it.effect("a notice that couldn't be queued is queued on its retry", () =>
  Effect.gen(function* () {
    yield* seedLead;
    const refused = yield* Deferred.make<void>();
    const delivered = yield* Deferred.make<KinEvent>();
    let subscriptions = 0;
    let attempts = 0;
    yield* Layer.build(
      TaskWake.layer.pipe(
        Layer.provideMerge(
          Layer.mock(KinEventQueue)({
            enqueue: (event) =>
              attempts++ === 0
                ? Deferred.succeed(refused, undefined).pipe(
                    Effect.andThen(Effect.die("invented queue failure")),
                  )
                : Deferred.succeed(delivered, event).pipe(Effect.as({ event, duplicate: false })),
          }),
        ),
        Layer.provide(
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadRecords: () => Effect.succeed({ messages: [], runs: [] } as never),
            streamDomainEvents: Stream.suspend(() => {
              subscriptions++;
              return Stream.make(updated(notice)).pipe(Stream.concat(Stream.never));
            }),
          }),
        ),
      ),
    );
    yield* Deferred.await(refused);
    yield* TestClock.adjust(1_000);
    const event = yield* Deferred.await(delivered);
    if (event._tag !== "task.finished") assert.fail(`Unexpected event: ${event._tag}`);
    assert.strictEqual(event.messageId, notice);
    // The feed itself never failed, so it was never followed again.
    assert.strictEqual(subscriptions, 1);
  }).pipe(Effect.provide(KinPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect(
  "one notice that always fails holds back neither the rest of the scan nor live ones",
  () => {
    const warnings: Array<string> = [];
    return Effect.gen(function* () {
      yield* seedLead;
      const queued = yield* Queue.unbounded<string>();
      let badTries = 0;
      let subscriptions = 0;
      const waiting = ["notice-a", "notice-b", "notice-c"];
      yield* Layer.build(
        TaskWake.layer.pipe(
          Layer.provideMerge(
            Layer.mock(KinEventQueue)({
              enqueue: (event) =>
                event._tag === "task.finished" && event.messageId === "notice-a"
                  ? Effect.sync(() => badTries++).pipe(
                      Effect.andThen(Effect.die("invented broken notice")),
                    )
                  : Queue.offer(queued, event._tag === "task.finished" ? event.messageId : "").pipe(
                      Effect.as({ event, duplicate: false }),
                    ),
            }),
          ),
          Layer.provide(
            Layer.mock(ThreadManagement.ThreadManagementService)({
              // Three notices wait from before a restart; the broken one is first.
              getThreadRecords: () =>
                Effect.succeed({
                  messages: waiting.map((id) => message(id, `run-${id}`)),
                  runs: waiting.map((id, index) => run(`run-${id}`, index + 2, id, "running")),
                } as never),
              streamDomainEvents: Stream.suspend(() => {
                subscriptions++;
                return Stream.make(updated("notice-live")).pipe(Stream.concat(Stream.never));
              }),
            }),
          ),
        ),
      );
      yield* TestClock.adjust("10 seconds");
      const got = [
        yield* Queue.take(queued),
        yield* Queue.take(queued),
        yield* Queue.take(queued),
      ].toSorted();
      assert.deepStrictEqual(got, ["notice-b", "notice-c", "notice-live"]);
      assert.strictEqual(badTries, 3);
      assert.strictEqual(subscriptions, 1);
      assert.lengthOf(
        warnings.filter((line) => line.includes("couldn't queue a finished-task notice")),
        1,
      );
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          KinPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer())),
          Logger.layer([Logger.make((entry) => void warnings.push(String(entry.message)))]),
        ),
      ),
    );
  },
);
