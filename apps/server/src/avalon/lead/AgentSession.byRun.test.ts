import { assert, it } from "@effect/vitest";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { companyWork, fullSessionRefusal, webSearchRefusal } from "./AgentSession.ts";
import { SESSION_REFUSAL } from "./Audience.ts";
import { ownerOnlyWakeup } from "./Audience.testkit.ts";
import { agentId, message, orgId, run, seedTasks, thread } from "./finishedTaskMarks.testkit.ts";
import { markOutside } from "./OutsideContent.ts";

const layer = AvalonPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer()));
const lead = ThreadId.make(thread);

/** A running owner-only turn on the lead's thread, its run as Avalon stored it. */
const turn = Effect.fn("test.turn")(function* (wakeupId: string, runId: string, startedAt = 0) {
  const sql = yield* SqlClient.SqlClient;
  yield* ownerOnlyWakeup({ orgId, agentId, wakeupId });
  yield* sql`UPDATE avalon_wakeups SET status = 'running', thread_id = ${thread}, run_id = ${runId},
      audience = 'owner_only', started_at = ${startedAt}
    WHERE wakeup_id = ${wakeupId}`;
});

/** A run and its first message, as T3 projects them. */
const runWith = Effect.fn("test.runWith")(function* (
  runId: string,
  ordinal: number,
  messageId: string,
  createdBy: "system" | "agent",
  status: "running" | "completed",
  taskIds?: ReadonlyArray<string>,
) {
  yield* run(runId, ordinal, messageId, undefined, status);
  yield* message(messageId, runId, createdBy, taskIds);
});

/** What the thread's built-in tools get now: shell, edits and sub-agents; whose turn; web search. */
const builtIn = Effect.gen(function* () {
  const shell = yield* fullSessionRefusal(lead);
  const found = yield* companyWork(lead);
  // Last: an allowed search marks the turn it follows.
  const web = yield* webSearchRefusal(lead, "news.example.com");
  return { shell, turn: found.turn?.wakeupId, web };
});

it.effect(
  "in a run no wake-up owns, every built-in tool is refused as with no turn, though a wake-up is still running",
  () =>
    Effect.gen(function* () {
      yield* seedTasks;
      yield* turn("w-turn", "run-own");
      yield* runWith("run-own", 1, `${STORED_ID.wakeupMsg}w-turn`, "system", "completed");
      // T3 started the finished task's notice by itself; no wake-up has claimed it.
      yield* runWith("run-notice", 2, "notice-1", "agent", "running", ["clean-task"]);
      assert.deepStrictEqual(yield* builtIn, {
        shell: SESSION_REFUSAL.none,
        turn: undefined,
        web: SESSION_REFUSAL.none,
      });
      // So nothing it read marks the clean turn that is still finishing.
      const sql = yield* SqlClient.SqlClient;
      assert.isEmpty(
        yield* sql`SELECT 1 FROM avalon_wakeup_outside_reads WHERE wakeup_id = 'w-turn'`,
      );
    }).pipe(Effect.provide(layer)),
);

const owned = [
  ["its own run", `${STORED_ID.wakeupMsg}w-turn`, "system", false],
  ["an adopted steer", `${STORED_ID.steerMsg}w-turn:1`, "system", false],
  ["a rescue", `${STORED_ID.rescueMsg}w-turn`, "system", false],
  ["a nudge", `${STORED_ID.nudgeMsg}w-turn`, "system", false],
  ["a claimed notice run", "notice-1", "agent", true],
] as const;

it.effect.each(owned)(
  "in %s, built-in tools follow the turn: allowed while clean, refused once it read outside content",
  ([, messageId, createdBy, claimed]) =>
    Effect.gen(function* () {
      yield* seedTasks;
      const current = messageId === `${STORED_ID.wakeupMsg}w-turn` ? "run-own" : "run-later";
      yield* turn("w-turn", claimed ? current : "run-own");
      if (current !== "run-own")
        yield* runWith("run-own", 1, `${STORED_ID.wakeupMsg}w-turn`, "system", "completed");
      yield* runWith(
        current,
        current === "run-own" ? 1 : 2,
        messageId,
        createdBy,
        "running",
        claimed ? ["clean-task"] : undefined,
      );
      assert.deepStrictEqual(yield* builtIn, { shell: undefined, turn: "w-turn", web: undefined });
      // The search just marked it.
      assert.strictEqual(yield* fullSessionRefusal(lead), SESSION_REFUSAL.outside);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "two wake-ups one after another on the thread: a call in the second's run is judged under the second, never the first",
  () =>
    Effect.gen(function* () {
      yield* seedTasks;
      const sql = yield* SqlClient.SqlClient;
      // The first finished outside-read; the second is clean and its run is going.
      yield* turn("w-first", "run-first", 0);
      yield* runWith("run-first", 1, `${STORED_ID.wakeupMsg}w-first`, "system", "completed");
      yield* markOutside({ orgId, wakeupId: "w-first" }, "web:news.example.com");
      yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE wakeup_id = 'w-first'`;
      yield* turn("w-second", "run-second", 1);
      yield* runWith("run-second", 2, `${STORED_ID.wakeupMsg}w-second`, "system", "running");
      assert.deepStrictEqual(yield* builtIn, {
        shell: undefined,
        turn: "w-second",
        web: undefined,
      });
      // The second's own mark refuses it; the first's never reached it.
      assert.strictEqual(yield* fullSessionRefusal(lead), SESSION_REFUSAL.outside);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a run of the first wake-up still going while the second waits to start is judged under neither",
  () =>
    Effect.gen(function* () {
      yield* seedTasks;
      const sql = yield* SqlClient.SqlClient;
      // The first is recorded finished, but its run is still going; the second's is queued.
      yield* turn("w-first", "run-first", 0);
      yield* runWith("run-first", 1, `${STORED_ID.wakeupMsg}w-first`, "system", "running");
      yield* markOutside({ orgId, wakeupId: "w-first" }, "web:news.example.com");
      yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE wakeup_id = 'w-first'`;
      yield* turn("w-second", "run-second", 1);
      yield* run("run-second", 2, `${STORED_ID.wakeupMsg}w-second`, undefined, "queued");
      yield* message(`${STORED_ID.wakeupMsg}w-second`, "run-second", "system");
      assert.deepStrictEqual(yield* builtIn, {
        shell: SESSION_REFUSAL.none,
        turn: undefined,
        web: SESSION_REFUSAL.none,
      });
      assert.isEmpty(
        yield* sql`SELECT 1 FROM avalon_wakeup_outside_reads WHERE wakeup_id = 'w-second'`,
      );
    }).pipe(Effect.provide(layer)),
);
