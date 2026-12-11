import { assert, it } from "@effect/vitest";
import {
  MessageId,
  NodeId,
  type OrchestrationV2ConversationMessage,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { decideComposedPage } from "../media/messageMedia.ts";
import * as KinPersistence from "../persistence/KinPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import {
  agentId,
  message,
  orgId,
  run,
  seedTasks,
  thread,
  wakeup,
} from "./finishedTaskMarks.testkit.ts";
import { KinEventQueue } from "./KinEventQueue.ts";
import { outsideRead } from "./OutsideContent.ts";
import * as TaskWake from "./TaskWake.ts";

const layer = KinPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer()));

/** What a page this turn builds now decides, by the rule `kin_visual` and doc pages use. */
const pageOf = (wakeupId: string) =>
  decideComposedPage({
    orgId,
    authorKind: "agent",
    authorAgentId: agentId,
    postingWakeupId: wakeupId,
    clientMessageId: null,
  });

const taskWake = TaskWake.make.pipe(
  Effect.provide(
    Layer.mergeAll(
      Layer.mock(KinEventQueue)({
        enqueue: (event) => Effect.succeed({ event, duplicate: false }),
      }),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadRecords: () => Effect.succeed({ messages: [], runs: [] } as never),
      }),
    ),
  ),
);

/** T3's notice as `TaskWake` hears it, in the run T3 put it in. */
const notice = (id: string, runId: string, taskId = "read-task") =>
  ({
    id: MessageId.make(id),
    threadId: ThreadId.make(thread),
    runId: RunId.make(runId),
    role: "user",
    createdAt: DateTime.makeUnsafe(0),
    delegatedCompletion: {
      parentRunId: RunId.make("delegating"),
      generation: 1,
      taskIds: [NodeId.make(taskId)],
    },
  }) as unknown as OrchestrationV2ConversationMessage;

// Each turn's own run first, then the run T3 steers the finished task's result into.
const steeredInto = [
  ["an adopted late steer", "kin-steer-msg:w-turn:1", "system", undefined],
  ["a reply rescue", "kin-rescue-msg:w-turn", "system", undefined],
  ["a reply nudge", "kin-nudge-msg:w-turn", "system", undefined],
  ["a restart continuation", "restart:w-turn", "agent", "run-own"],
] as const;

it.effect.each(steeredInto)(
  "a marked task's result steered into %s makes the turn's next page wait",
  ([, firstMessage, createdBy, continues]) =>
    Effect.gen(function* () {
      yield* seedTasks;
      yield* wakeup("w-turn", "run-own");
      yield* run("run-own", 1, "kin-wakeup-msg:w-turn");
      yield* message("kin-wakeup-msg:w-turn", "run-own", "system");
      yield* run("run-later", 2, firstMessage, continues);
      yield* message(firstMessage, "run-later", createdBy);
      assert.strictEqual(yield* pageOf("w-turn"), "auto");
      // T3 steers the result in; Kin has not seen the notice yet.
      yield* message("notice-1", "run-later", "agent", ["read-task"]);
      assert.strictEqual(yield* pageOf("w-turn"), "tap");
      assert.isTrue(yield* outsideRead({ orgId, wakeupId: "w-turn" }));
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a marked task's result steered in during the launch window, before Kin stores the run, makes the next page wait",
  () =>
    Effect.gen(function* () {
      yield* seedTasks;
      // Kin started the run and has not written its id yet.
      yield* wakeup("w-turn", null);
      yield* run("run-own", 1, "kin-wakeup-msg:w-turn");
      yield* message("kin-wakeup-msg:w-turn", "run-own", "system");
      yield* message("notice-1", "run-own", "agent", ["read-task"]);
      assert.strictEqual(yield* pageOf("w-turn"), "tap");
    }).pipe(Effect.provide(layer)),
);

it.effect("Kin marks the wake-up whose run the notice reached, running or since finished", () =>
  Effect.gen(function* () {
    yield* seedTasks;
    yield* wakeup("w-turn", "run-own", "completed");
    yield* run("run-own", 1, "kin-wakeup-msg:w-turn");
    yield* message("kin-wakeup-msg:w-turn", "run-own", "system");
    yield* run("run-later", 2, "kin-steer-msg:w-turn:1");
    yield* message("kin-steer-msg:w-turn:1", "run-later", "system");
    yield* message("notice-1", "run-later", "agent", ["read-task"]);
    const wake = yield* taskWake;
    yield* wake.enqueue(notice("notice-1", "run-later"));
    assert.isTrue(yield* outsideRead({ orgId, wakeupId: "w-turn" }));
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a marked notice queued behind a clean running turn leaves that turn clean; the turn that claims it is marked",
  () =>
    Effect.gen(function* () {
      yield* seedTasks;
      yield* wakeup("w-clean", "run-own");
      yield* run("run-own", 1, "kin-wakeup-msg:w-clean");
      yield* message("kin-wakeup-msg:w-clean", "run-own", "system");
      // T3 queued the notice as a run of its own behind the turn going now.
      yield* run("run-notice", 2, "notice-1", undefined, "queued");
      yield* message("notice-1", "run-notice", "agent", ["read-task"]);
      const wake = yield* taskWake;
      yield* wake.enqueue(notice("notice-1", "run-notice"));
      assert.isFalse(yield* outsideRead({ orgId, wakeupId: "w-clean" }));
      assert.strictEqual(yield* pageOf("w-clean"), "auto");
      // Another wake-up takes the notice's run over.
      yield* wakeup("w-claims", "run-notice", "completed");
      yield* wake.enqueue(notice("notice-1", "run-notice"));
      assert.isTrue(yield* outsideRead({ orgId, wakeupId: "w-claims" }));
      assert.strictEqual(yield* pageOf("w-claims"), "tap");
      assert.isFalse(yield* outsideRead({ orgId, wakeupId: "w-clean" }));
      // Started under the wake-up that owns it, it is still not the clean turn's.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'completed'
        WHERE run_id = 'run-notice'`;
      assert.strictEqual(yield* pageOf("w-clean"), "auto");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a marked notice T3 started by itself behind the turn's run, then a rescue behind that, makes the turn's page wait",
  () =>
    Effect.gen(function* () {
      yield* seedTasks;
      yield* wakeup("w-turn", "run-own");
      yield* run("run-own", 1, "kin-wakeup-msg:w-turn");
      yield* message("kin-wakeup-msg:w-turn", "run-own", "system");
      // Queued behind the turn's run, the notice has reached nobody.
      yield* run("run-notice", 2, "notice-1", undefined, "queued");
      yield* message("notice-1", "run-notice", "agent", ["read-task"]);
      assert.strictEqual(yield* pageOf("w-turn"), "auto");
      // The turn's run ends, T3 starts the notice's run with no wake-up of its own, and the same
      // wake-up sends a rescue behind it: that run holds the task's text.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'completed'
        WHERE run_id = 'run-notice'`;
      yield* run("run-rescue", 3, "kin-rescue-msg:w-turn");
      yield* message("kin-rescue-msg:w-turn", "run-rescue", "system");
      assert.strictEqual(yield* pageOf("w-turn"), "tap");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a marked notice T3 ran by itself before the turn's own run counts when the turn carries the session on",
  () =>
    Effect.gen(function* () {
      yield* seedTasks;
      yield* run("run-notice", 2, "notice-1", undefined, "completed");
      yield* message("notice-1", "run-notice", "agent", ["read-task"]);
      // The next turn's run carries the session on: it holds the task's text.
      yield* wakeup("w-carried", "run-carried");
      yield* run("run-carried", 3, "kin-wakeup-msg:w-carried");
      yield* message("kin-wakeup-msg:w-carried", "run-carried", "system");
      assert.strictEqual(yield* pageOf("w-carried"), "tap");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a marked notice T3 ran by itself before a turn that starts its session afresh is not that turn's",
  () =>
    Effect.gen(function* () {
      yield* seedTasks;
      yield* run("run-notice", 2, "notice-1", undefined, "completed");
      yield* message("notice-1", "run-notice", "agent", ["read-task"]);
      yield* wakeup("w-fresh", "run-fresh");
      yield* run("run-fresh", 4, "kin-wakeup-msg:w-fresh", undefined, "running", true);
      yield* message("kin-wakeup-msg:w-fresh", "run-fresh", "system");
      assert.strictEqual(yield* pageOf("w-fresh"), "auto");
    }).pipe(Effect.provide(layer)),
);

it.effect("a marked notice cancelled before it started has reached nobody", () =>
  Effect.gen(function* () {
    yield* seedTasks;
    yield* wakeup("w-turn", "run-own");
    yield* run("run-own", 1, "kin-wakeup-msg:w-turn");
    yield* message("kin-wakeup-msg:w-turn", "run-own", "system");
    yield* run("run-notice", 2, "notice-1", undefined, "cancelled");
    yield* message("notice-1", "run-notice", "agent", ["read-task"]);
    assert.strictEqual(yield* pageOf("w-turn"), "auto");
  }).pipe(Effect.provide(layer)),
);
