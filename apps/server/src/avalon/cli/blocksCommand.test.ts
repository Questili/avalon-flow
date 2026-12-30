import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as NetService from "@t3tools/shared/Net";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as TestConsole from "effect/testing/TestConsole";
import * as Command from "effect/cli/Command";

import * as AvalonBlocks from "../blocks/AvalonBlocks.ts";
import { toolAttempt } from "../lead/AgentSession.ts";
import { DAY_MS } from "../durations.ts";
import { runAvalonMigrations } from "../persistence/AvalonMigrations.ts";
import { blocksCommand } from "./blocksCommand.ts";

it.effect("prints grouped counts, scoped to a company and the requested days", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const base = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-blocks-" });
    const state = path.join(base, "userdata");
    yield* fs.makeDirectory(state);
    const orgId = AvalonOrgId.make("fixture");
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runAvalonMigrations();
      yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Fixture', '1970-01-01')`;
      const { record } = yield* AvalonBlocks.AvalonBlocks;
      const hit = {
        orgId,
        rule: "role",
        attempted: "avalon.host.status",
        place: "member",
      } as const;
      yield* record(hit);
      yield* TestClock.adjust(3 * DAY_MS);
      yield* record(hit);
      yield* record(hit);
      yield* record({
        ...hit,
        rule: "tool.other_machine",
        attempted: toolAttempt("delegate_task"),
        place: "owner",
      });
    }).pipe(
      Effect.provide(
        AvalonBlocks.layer.pipe(
          Layer.provideMerge(
            NodeSqliteClient.layer({ filename: path.join(state, "statev2.sqlite") }),
          ),
        ),
      ),
    );
    yield* Command.runWith(blocksCommand, { version: "0.0.0" })([
      "--base-dir",
      base,
      "--days",
      "2",
    ]);
    assert.deepStrictEqual(yield* TestConsole.logLines, [
      "Company\tRule\tDetail\tAttempted\tWhere\tCount",
      "fixture\trole\t\tavalon.host.status\tmember\t2",
      "fixture\ttool.other_machine\t\tdelegate_task\towner\t1",
    ]);
  }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, TestConsole.layer, NetService.layer))),
);
