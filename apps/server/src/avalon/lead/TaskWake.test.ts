import { assert, it } from "@effect/vitest";
import { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonEvent } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { EventId, MessageId, NodeId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import * as Clock from "effect/Clock";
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
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { ownerOnlyWakeup } from "./Audience.testkit.ts";
import { AvalonEventQueue, layer as avalonEventQueueLayer } from "./AvalonEventQueue.ts";
import { hashedEventId } from "./eventIds.ts";
import { outsideRead, outsideStamp } from "./OutsideContent.ts";
import * as TaskWake from "./TaskWake.ts";

const orgId = AvalonOrgId.make("org");
const agentId = AvalonAgentId.make("tech");
const leadThread = ThreadId.make(`${STORED_ID.prefix}tech`);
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
  const runs = [run("turn", 1, `${STORED_ID.wakeup}w1`, "running")];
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
    yield* sql`UPDATE avalon_wakeups SET run_id = 'delegating' WHERE wakeup_id = 'w0'`;
    yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at)
        VALUES (${leadThread}, ${orgId}, ${agentId}, '2026-11-08T00:00:00.000Z')`;
    const enqueued: Array<AvalonEvent> = [];
    const records = {
      messages: [message(notice, "wake")],
      runs: [run("wake", 2, notice, "running")],
    };
    const wake = yield* TaskWake.make.pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.mock(AvalonEventQueue)({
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
    yield* wake.enqueue(message("shared-notice", null, ThreadId.make(`${STORED_ID.shared}tech`)));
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
  }).pipe(
    Effect.provide(AvalonPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer()))),
  ),
);

it.effect(
  "a finished task's wake carries the outside reads of the task's own run, and fails closed without its link",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* ownerOnlyWakeup({ orgId, agentId, wakeupId: "w-seed" });
      yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at)
        VALUES (${leadThread}, ${orgId}, ${agentId}, '2026-11-08T00:00:00.000Z')`;
      const child = (id: string) =>
        sql`INSERT INTO orchestration_v2_projection_subagents (subagent_id, thread_id, run_id,
          parent_node_id, provider, child_thread_id, origin, status, updated_at, payload_json)
          VALUES (${id}, ${leadThread}, 'delegating', 'node', 'codex', ${`child-of-${id}`},
            'app_owned', 'completed', '', '{}')`;
      yield* child("read-task");
      yield* child("clean-task");
      // The marked child read a web page in its own run, kept under its task scope.
      yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
        VALUES (${orgId}, 'task:child-of-read-task', 0, 'web:news.example.com')`;
      const wake = yield* TaskWake.make.pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.mock(AvalonEventQueue)({
              enqueue: (event) => Effect.succeed({ event, duplicate: false }),
            }),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              getThreadRecords: () => Effect.succeed({ messages: [], runs: [] } as never),
            }),
          ),
        ),
      );
      const finish = (id: string, taskIds: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          const done = {
            ...message(id, null),
            delegatedCompletion: {
              parentRunId: RunId.make("delegating"),
              generation: 1,
              taskIds: taskIds.map((one) => NodeId.make(one)),
            },
          } as unknown as OrchestrationV2ConversationMessage;
          yield* wake.enqueue(done);
          const [row] = yield* sql<{ source: string }>`SELECT outside_from AS source
            FROM avalon_event_outside
            WHERE org_id = ${orgId} AND event_id = ${hashedEventId("task", MessageId.make(id))}`;
          return row?.source;
        });
      assert.strictEqual(yield* finish("finish-clean", ["clean-task"]), undefined);
      assert.include(
        yield* finish("finish-read", ["clean-task", "read-task"]),
        "web:news.example.com",
      );
      assert.include(yield* finish("finish-unknown", ["never-linked"]), "delegated-task");
    }).pipe(
      Effect.provide(AvalonPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer()))),
    ),
);

it.effect(
  "a marked task's notice steered into a turn already going marks that turn; a clean task's leaves it",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* ownerOnlyWakeup({ orgId, agentId, wakeupId: "w-seed" });
      yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at)
        VALUES (${leadThread}, ${orgId}, ${agentId}, '2026-11-08T00:00:00.000Z')`;
      // The lead's turn is going: its run is the one T3 steers the notice into.
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status,
          event_ids, thread_id, run_id)
        VALUES ('w-going', ${orgId}, ${agentId}, 'model', 0, 'running', '[]', ${leadThread},
          'run-going')`;
      // Its run, as T3's projection keeps it: started by Avalon's own message for this wake-up.
      yield* sql`INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, provider,
          status, requested_at, payload_json)
        VALUES ('run-going', ${leadThread}, 1, 'codex', 'running', '',
          json_object('userMessageId', ${`${STORED_ID.wakeupMsg}w-going`}))`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages (message_id, thread_id, run_id,
          role, streaming, created_at, updated_at, payload_json)
        VALUES (${`${STORED_ID.wakeupMsg}w-going`}, ${leadThread}, 'run-going', 'user', 0, '', '',
          json_object('createdBy', 'system', 'creationSource', 'server'))`;
      const child = (id: string) =>
        sql`INSERT INTO orchestration_v2_projection_subagents (subagent_id, thread_id, run_id,
          parent_node_id, provider, child_thread_id, origin, status, updated_at, payload_json)
          VALUES (${id}, ${leadThread}, 'delegating', 'node', 'codex', ${`child-of-${id}`},
            'app_owned', 'completed', '', '{}')`;
      yield* child("clean-task");
      yield* child("read-task");
      yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
        VALUES (${orgId}, 'task:child-of-read-task', 0, 'web:news.example.com')`;
      const wake = yield* TaskWake.make.pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.mock(AvalonEventQueue)({
              enqueue: (event) => Effect.succeed({ event, duplicate: false }),
            }),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              getThreadRecords: () => Effect.succeed({ messages: [], runs: [] } as never),
            }),
          ),
        ),
      );
      const steered = (id: string, taskId: string) =>
        ({
          ...message(id, "run-going"),
          delegatedCompletion: {
            parentRunId: RunId.make("delegating"),
            generation: 1,
            taskIds: [NodeId.make(taskId)],
          },
        }) as unknown as OrchestrationV2ConversationMessage;
      yield* wake.enqueue(steered("steer-clean", "clean-task"));
      assert.isFalse(yield* outsideRead({ orgId, wakeupId: "w-going" }));
      yield* wake.enqueue(steered("steer-read", "read-task"));
      assert.include(yield* outsideStamp({ orgId, wakeupId: "w-going" }), "web:news.example.com");
    }).pipe(
      Effect.provide(AvalonPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer()))),
    ),
);

it.effect("resumes delivering task notices after the domain event stream fails", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* ownerOnlyWakeup({ orgId, agentId, wakeupId: "w0" });
    yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at)
        VALUES (${leadThread}, ${orgId}, ${agentId}, '2026-11-08T00:00:00.000Z')`;
    const first = yield* Deferred.make<void>();
    const delivered = yield* Deferred.make<AvalonEvent>();
    let subscriptions = 0;
    yield* Layer.build(
      TaskWake.layer.pipe(
        Layer.provideMerge(
          Layer.mock(AvalonEventQueue)({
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
  }).pipe(
    Effect.provide(AvalonPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer()))),
  ),
);

const seedLead = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* ownerOnlyWakeup({ orgId, agentId, wakeupId: "w0" });
  yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at)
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
    const delivered = yield* Deferred.make<AvalonEvent>();
    let subscriptions = 0;
    let attempts = 0;
    yield* Layer.build(
      TaskWake.layer.pipe(
        Layer.provideMerge(
          Layer.mock(AvalonEventQueue)({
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
  }).pipe(
    Effect.provide(AvalonPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer()))),
  ),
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
            Layer.mock(AvalonEventQueue)({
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
          AvalonPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer())),
          Logger.layer([Logger.make((entry) => void warnings.push(String(entry.message)))]),
        ),
      ),
    );
  },
);

const notices = (ids: ReadonlyArray<string>, createdAt: (index: number) => number = () => 0) => ({
  messages: ids.map((id, index) => ({
    ...message(id, `run-${id}`),
    createdAt: DateTime.makeUnsafe(createdAt(index)),
  })),
  runs: ids.map((id, index) => run(`run-${id}`, index + 2, id, "running")),
});
const queuedNotices = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return (yield* sql<{ id: string }>`SELECT json_extract(json, '$.messageId') AS id
    FROM avalon_events WHERE tag = 'task.finished' ORDER BY id`).map((row) => row.id);
});

/** The real queue, with `around` deciding each try before it reaches it. */
const wakeWith = (input: {
  readonly records: () => Effect.Effect<unknown>;
  readonly live?: ReadonlyArray<string>;
  readonly around?: (
    event: AvalonEvent,
    queue: (typeof AvalonEventQueue)["Service"],
  ) => ReturnType<(typeof AvalonEventQueue)["Service"]["enqueue"]>;
}) =>
  Layer.build(
    TaskWake.layer.pipe(
      Layer.provide(
        Layer.effect(
          AvalonEventQueue,
          Effect.map(AvalonEventQueue, (real) => ({
            ...real,
            enqueue: (event: AvalonEvent) =>
              input.around === undefined ? real.enqueue(event) : input.around(event, real),
          })),
        ).pipe(Layer.provide(avalonEventQueueLayer)),
      ),
      Layer.provide(
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadRecords: () => input.records() as never,
          streamDomainEvents: Stream.fromIterable((input.live ?? []).map(updated)).pipe(
            Stream.concat(Stream.never),
          ),
        }),
      ),
    ),
  );

const withQueue = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.provide(AvalonPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer()))),
  );

it.effect("a notice whose quick tries all failed is queued once by the next slow pass", () =>
  withQueue(
    Effect.gen(function* () {
      yield* seedLead;
      const gaveUp = yield* Deferred.make<void>();
      const queued = yield* Deferred.make<void>();
      let tries = 0;
      yield* wakeWith({
        records: () => Effect.succeed(notices([notice])),
        around: (event, queue) =>
          ++tries <= 3
            ? (tries === 3 ? Deferred.succeed(gaveUp, undefined) : Effect.void).pipe(
                Effect.andThen(Effect.die("invented busy database")),
              )
            : queue.enqueue(event).pipe(Effect.tap(() => Deferred.succeed(queued, undefined))),
      });
      yield* TestClock.adjust("3 seconds");
      yield* Deferred.await(gaveUp);
      assert.deepStrictEqual(yield* queuedNotices, []);
      yield* TestClock.adjust("5 minutes");
      yield* Deferred.await(queued);
      yield* TestClock.adjust("15 minutes");
      assert.deepStrictEqual(yield* queuedNotices, [notice]);
      assert.strictEqual(tries, 4);
    }),
  ),
);

it.effect("a notice whose quick tries failed is queued by the next pass after its run ended", () =>
  withQueue(
    Effect.gen(function* () {
      yield* seedLead;
      const gaveUp = yield* Deferred.make<void>();
      const queued = yield* Deferred.make<void>();
      let tries = 0;
      // T3's run for the notice is going while the quick tries fail, and done by the slow pass.
      let records = notices([notice]);
      yield* wakeWith({
        records: () => Effect.succeed(records),
        around: (event, queue) =>
          ++tries <= 3
            ? (tries === 3 ? Deferred.succeed(gaveUp, undefined) : Effect.void).pipe(
                Effect.andThen(Effect.die("invented busy database")),
              )
            : queue.enqueue(event).pipe(Effect.tap(() => Deferred.succeed(queued, undefined))),
      });
      yield* TestClock.adjust("3 seconds");
      yield* Deferred.await(gaveUp);
      records = {
        messages: records.messages,
        runs: [run(`run-${notice}`, 2, notice, "completed")],
      };
      yield* TestClock.adjust("5 minutes");
      yield* Deferred.await(queued);
      assert.deepStrictEqual(yield* queuedNotices, [notice]);
      assert.strictEqual(tries, 4);
    }),
  ),
);

it.effect("a live delivery racing a slow pass queues the notice once; ten passes add nothing", () =>
  withQueue(
    Effect.gen(function* () {
      yield* seedLead;
      const passes = yield* Queue.unbounded<void>();
      const answers = yield* Queue.unbounded<boolean>();
      const passArrived = yield* Deferred.make<void>();
      let waiting = notices([]);
      let tries = 0;
      yield* wakeWith({
        live: [notice],
        records: () => Queue.offer(passes, undefined).pipe(Effect.as(waiting)),
        // The live try is held until the slow pass, having found it unqueued, tries it too.
        around: (event, queue) =>
          (++tries === 1
            ? Deferred.await(passArrived)
            : Deferred.succeed(passArrived, undefined)
          ).pipe(
            Effect.andThen(queue.enqueue(event)),
            Effect.tap((result) => Queue.offer(answers, result.duplicate)),
          ),
      });
      yield* Queue.take(passes);
      waiting = notices([notice]);
      yield* TestClock.adjust("5 minutes");
      yield* Queue.take(passes);
      const raced = [yield* Queue.take(answers), yield* Queue.take(answers)].toSorted();
      assert.deepStrictEqual(raced, [false, true]);
      for (let pass = 1; pass <= 10; pass++) {
        yield* TestClock.adjust("5 minutes");
        yield* Queue.take(passes);
      }
      yield* TestClock.adjust("5 minutes");
      yield* Queue.take(passes);
      assert.deepStrictEqual(yield* queuedNotices, [notice]);
      assert.strictEqual(tries, 2);
    }),
  ),
);

it.effect("a slow pass due while another pass still runs is skipped, not queued", () =>
  withQueue(
    Effect.gen(function* () {
      yield* seedLead;
      const reads = yield* Queue.unbounded<void>();
      const release = yield* Deferred.make<void>();
      let read = 0;
      yield* wakeWith({
        records: () =>
          Queue.offer(reads, undefined).pipe(
            Effect.andThen(++read === 1 ? Deferred.await(release) : Effect.void),
            Effect.as(notices([])),
          ),
      });
      yield* Queue.take(reads);
      yield* TestClock.adjust("5 minutes");
      yield* Deferred.succeed(release, undefined);
      yield* TestClock.adjust("4 minutes");
      assert.strictEqual(yield* Queue.size(reads), 0);
      yield* TestClock.adjust("1 minute");
      yield* Queue.take(reads);
      assert.strictEqual(read, 2);
    }),
  ),
);

it.effect("a pass queues every waiting notice, oldest first", () =>
  withQueue(
    Effect.gen(function* () {
      yield* seedLead;
      const queued = yield* Queue.unbounded<readonly [string, number]>();
      const ids = Array.from({ length: 52 }, (_, index) => `notice-${index}`);
      // Listed newest first, so only the pass's own order puts the oldest first.
      const waiting = notices(ids.toReversed(), (index) => (ids.length - index) * 1_000);
      yield* wakeWith({
        records: () => Effect.succeed(waiting),
        around: (event, queue) =>
          queue
            .enqueue(event)
            .pipe(
              Effect.tap(() =>
                Effect.flatMap(Clock.currentTimeMillis, (now) =>
                  event._tag === "task.finished"
                    ? Queue.offer(queued, [event.messageId, now] as const)
                    : Effect.void,
                ),
              ),
            ),
      });
      // No cap: one stuck notice must not hold a newer one back for a pass.
      const got = yield* Effect.forEach(ids, () => Queue.take(queued));
      assert.deepStrictEqual(
        got.map(([id]) => id),
        ids,
      );
      assert.isTrue(got.every(([, at]) => at < 300_000));
    }),
  ),
);
