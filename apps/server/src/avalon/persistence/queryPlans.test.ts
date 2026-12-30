// oxlint-disable effecttsgo/any-unknown-in-error-context -- each hot read fails in its own way, and any failure fails the test.
// Loaded first: the chat and trigger modules import each other.
import "../chat/AvalonChatService.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonChatError,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";

import * as ServerConfig from "../../config.ts";
import { makeMigratedSqliteLayer } from "./migratedSqlite.testkit.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import * as RefreshHub from "../chat/AvalonRefreshHub.ts";
import { visible } from "../files/visibility.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import { laneFor } from "../reply/replyLane.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import * as AvalonPersistence from "./AvalonPersistence.ts";

// The server's own SQLite on the migrated schema with no statistics, as every host runs once
// startup clears sqlite_stat1 (`Sqlite.ts`): the plan a hot query gets there is the one it ships.

const orgId = AvalonOrgId.make("org");
const ownerId = AvalonPersonId.make("owner");
const memberId = AvalonPersonId.make("zoya");

const layer = Layer.mergeAll(
  Layer.mock(AvalonIdentity)({
    owner: { _tag: "person", orgId, personId: ownerId },
    isAgentThread: () => false,
    isLeadThread: () => false,
  }),
  Layer.mock(AvalonLevelGate)({
    ask: () =>
      Effect.fail(new AvalonChatError({ reason: "unavailable", message: "No chat here." })),
  }),
).pipe(
  Layer.provideMerge(RefreshHub.layer),
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-query-plans-" })),
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
);

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const created = "2026-01-01T00:00:00.000Z";
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Ambermill', ${created})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${ownerId}, ${orgId}, 'rhea', 'Rhea', ${created}, 'owner'),
      (${memberId}, ${orgId}, 'zoya', 'Zoya', ${created}, 'member')`;
  yield* sql`INSERT INTO avalon_files (org_id, file_id, serial, kind, name, name_key, disk_name, disk_key,
      created_at, changed_at, changed_by_kind)
    VALUES (${orgId}, 'root', 1, 'folder', '', '', '', '', 0, 0, 'system')`;
});

/**
 * A hot query, by the read that runs it: each statement `run` executes whose text matches `match`
 * must have a plan step that searches table alias `alias` with `index`.
 */
interface HotQuery {
  readonly name: string;
  readonly run: Effect.Effect<unknown, unknown, Layer.Success<typeof layer>>;
  readonly match: RegExp;
  readonly alias: string;
  readonly index: string;
}

/** Add a hot query here, one line each, once its index is in a migration. */
const HOT_QUERIES: ReadonlyArray<HotQuery> = [
  {
    name: "Who may see a file: its own folders, never every file in the company",
    run: visible(
      orgId,
      { all: false, people: [{ personId: memberId, owner: false, money: false }] },
      ["root"],
    ),
    match: /json_array_length\(s\.chain_json\)/,
    alias: "n",
    index: String.raw`sqlite_autoindex_avalon_files_1 \(org_id=\? AND file_id`,
  },
  {
    name: "A turn's reply lane, from its own events",
    run: laneFor({
      orgId,
      agentId: AvalonAgentId.make("lead"),
      wakeupId: AvalonWakeupId.make("wake"),
    }),
    match: /FROM avalon_events e\s+WHERE org_id = \?/,
    alias: "e",
    index: "idx_avalon_events_org_wakeup",
  },
  {
    name: "Repeating record children by org and repeat_of",
    run: Effect.flatMap(
      SqlClient.SqlClient,
      (sql) =>
        sql`SELECT rid FROM avalon_engine_ids
          WHERE org_id = ${orgId} AND repeat_of = 'tasks:1' AND kind = 1`,
    ),
    match: /FROM avalon_engine_ids\s+WHERE org_id = \? AND repeat_of =/,
    alias: "avalon_engine_ids",
    index: "avalon_engine_ids_repeat_of",
  },
  {
    name: "Definition and publish history scans where rid IS NULL",
    run: Effect.flatMap(
      SqlClient.SqlClient,
      (sql) =>
        sql`SELECT seq FROM avalon_engine_changes
          WHERE org_id = ${orgId} AND rid IS NULL AND op = 'publish'
          ORDER BY seq DESC`,
    ),
    match: /FROM avalon_engine_changes\s+WHERE org_id = \? AND rid IS NULL/,
    alias: "avalon_engine_changes",
    index: "avalon_engine_changes_def",
  },
];

/** The plan steps for each statement `run` executes whose text matches `match`. */
const plansOf = Effect.fn("AvalonQueryPlans.plansOf")(function* (query: HotQuery) {
  const sql = yield* SqlClient.SqlClient;
  const ran: Array<readonly [string, ReadonlyArray<unknown>]> = [];
  const record: Statement.Transformer = (statement) =>
    Effect.sync(() => {
      const [text, params] = statement.compile();
      if (query.match.test(text)) ran.push([text, params]);
      return statement;
    });
  yield* query.run.pipe(Effect.provideService(Statement.CurrentTransformer, record));
  return yield* Effect.forEach(ran, ([text, params]) =>
    sql
      .unsafe<{ readonly detail: string }>(`EXPLAIN QUERY PLAN ${text}`, params)
      .pipe(Effect.map((rows) => rows.map((row) => row.detail))),
  );
});

it.effect("each hot Avalon query searches with the index it was given", () =>
  Effect.gen(function* () {
    yield* seed;
    for (const query of HOT_QUERIES) {
      const plans = yield* plansOf(query);
      assert.isAbove(plans.length, 0, `${query.name}: no statement matched`);
      const step = new RegExp(`\\bSEARCH ${query.alias} USING (COVERING )?INDEX ${query.index}\\b`);
      for (const plan of plans)
        assert.isTrue(
          plan.some((detail) => step.test(detail)),
          `${query.name}: ${plan.join(" | ")}`,
        );
    }
  }).pipe(Effect.provide(layer)),
);
