import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import {
  agentId,
  message,
  orgId,
  run,
  seedTasks,
  thread,
  wakeup,
} from "../lead/finishedTaskMarks.testkit.ts";
import * as KinPersistence from "../persistence/KinPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { wakeupOfRun } from "./wakeupRuns.ts";

const layer = KinPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer()));

it.effect(
  "wakeupOfRun names the wake-up a run belongs to: its own, launch window, steer, rescue, nudge and continuation; never another's or an unclaimed notice's",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seedTasks;
      const owner = (runId: string) =>
        wakeupOfRun(
          sql,
          { threadId: thread, runId },
          sql`w.org_id = ${orgId} AND w.agent_id = ${agentId}`,
        ).pipe(Effect.map((rows) => rows.map((row) => row.wakeupId)));
      yield* wakeup("w-a", "run-a");
      yield* run("run-a", 1, "kin-wakeup-msg:w-a");
      yield* message("kin-wakeup-msg:w-a", "run-a", "system");
      for (const [runId, ordinal, first, createdBy, continues] of [
        ["run-steer", 2, "kin-steer-msg:w-a:1", "system", undefined],
        ["run-rescue", 3, "kin-rescue-msg:w-a", "system", undefined],
        ["run-nudge", 4, "kin-nudge-msg:w-a", "system", undefined],
        ["run-restart", 5, "restart:w-a", "agent", "run-steer"],
      ] as const) {
        yield* run(runId, ordinal, first, continues);
        yield* message(first, runId, createdBy);
      }
      for (const runId of ["run-a", "run-steer", "run-rescue", "run-nudge", "run-restart"])
        assert.deepStrictEqual(yield* owner(runId), ["w-a"], runId);
      // A notice T3 queued as its own run belongs to nobody until a wake-up claims it.
      yield* run("run-notice", 6, "notice-1");
      yield* message("notice-1", "run-notice", "agent", ["read-task"]);
      assert.deepStrictEqual(yield* owner("run-notice"), []);
      yield* wakeup("w-b", "run-notice", "completed");
      assert.deepStrictEqual(yield* owner("run-notice"), ["w-b"]);
      // A provider that takes no steer mid-prompt starts the same run again on the steer's message.
      yield* wakeup("w-d", "run-d", "completed");
      yield* run("run-d", 8, "kin-steer-msg:w-d:1");
      yield* message("kin-steer-msg:w-d:1", "run-d", "system");
      assert.deepStrictEqual(yield* owner("run-d"), ["w-d"]);
      // The launch window: the wake-up's own run before Kin stores its id.
      yield* wakeup("w-c", null, "completed");
      yield* run("run-c", 7, "kin-wakeup-msg:w-c");
      yield* message("kin-wakeup-msg:w-c", "run-c", "system");
      assert.deepStrictEqual(yield* owner("run-c"), ["w-c"]);
    }).pipe(Effect.provide(layer)),
);
