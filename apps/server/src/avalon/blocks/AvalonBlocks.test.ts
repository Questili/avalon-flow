import { assert, it } from "@effect/vitest";
import { expectTypeOf } from "vite-plus/test";
import { AVALON_BLOCK_DETAIL_CODES, AVALON_BLOCK_RULE_IDS } from "@t3tools/contracts/avalonBlocks";
import { AvalonChatId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AVALON_BLOCK_RULES } from "../../../../../packages/client-runtime/src/avalon/avalonBlockRules.ts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as AvalonBlocks from "./AvalonBlocks.ts";

it.effect("swallows an insert failure without changing the caller's refusal", () =>
  Effect.gen(function* () {
    const orgId = AvalonOrgId.make("fixture");
    const sqlFailure = yield* Effect.exit((yield* AvalonBlocks.AvalonBlocks).top(orgId, 1));
    assert.isTrue(Exit.isFailure(sqlFailure));
    const refusal = "fixture refusal";
    const result = yield* (yield* AvalonBlocks.AvalonBlocks)
      .record({ rule: "role", attempted: "avalon.host.status", place: "member", orgId })
      .pipe(Effect.andThen(Effect.fail(refusal)), Effect.flip);
    assert.strictEqual(result, refusal);
  }).pipe(Effect.provide(AvalonBlocks.layer.pipe(Layer.provide(Sqlite.layerMemory)))),
);

const layer = Layer.provideMerge(AvalonBlocks.layer, Sqlite.layerMemory);
const DAY = 86_400_000;
const NOW = 30 * DAY;
const tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE avalon_gate_hits (at INTEGER NOT NULL, rule TEXT NOT NULL,
    attempted TEXT NOT NULL, place TEXT NOT NULL, org_id TEXT NOT NULL, agent_id TEXT,
    person_id TEXT, wakeup_id TEXT, chat_id TEXT, detail TEXT, release_at INTEGER)`;
  yield* sql`CREATE TABLE avalon_agents (agent_id TEXT PRIMARY KEY, org_id TEXT, display_name TEXT)`;
  yield* sql`CREATE TABLE avalon_people (person_id TEXT PRIMARY KEY, org_id TEXT, display_name TEXT)`;
  yield* sql`CREATE TABLE avalon_wakeups (org_id TEXT, wakeup_id TEXT, agent_id TEXT, event_ids TEXT)`;
  yield* sql`CREATE TABLE avalon_events (event_id TEXT PRIMARY KEY, org_id TEXT, agent_id TEXT, wakeup_id TEXT, json TEXT)`;
  yield* sql`CREATE TABLE avalon_messages (message_id TEXT PRIMARY KEY, org_id TEXT, chat_id TEXT,
    source_wakeup_id TEXT)`;
  yield* sql`INSERT INTO avalon_agents VALUES ('growth', 'fixture', 'Growth'), ('growth-2', 'other', 'Other')`;
  yield* sql`INSERT INTO avalon_people VALUES ('zoya', 'fixture', 'Zoya')`;
  yield* sql`CREATE TABLE avalon_chats (org_id TEXT, chat_id TEXT, PRIMARY KEY (org_id, chat_id))`;
  yield* sql`INSERT INTO avalon_chats VALUES ('fixture', 'chat-a'), ('fixture', 'chat-b'), ('other', 'private-chat')`;
  // w-1 was asked in chat-a; w-2 replied in chat-a; w-3 belongs to chat-b.
  yield* sql`INSERT INTO avalon_events VALUES ('e-1', 'fixture', 'growth', 'w-1', '{"chatId":"chat-a"}'),
    ('e-3', 'fixture', 'growth', 'w-3', '{"chatId":"chat-b"}'),
    ('e-4', 'fixture', 'growth', NULL, '{"chatId":"chat-a"}'),
    ('e-other', 'other', 'growth', NULL, '{"chatId":"chat-b"}')`;
  yield* sql`INSERT INTO avalon_wakeups VALUES ('fixture', 'w-4', 'growth', '["e-4","e-other"]')`;
  yield* sql`INSERT INTO avalon_messages VALUES ('m-2', 'fixture', 'chat-a', 'w-2')`;
  const hit = (at: number, rule: string, attempted: string, wakeup: string | null) =>
    sql`INSERT INTO avalon_gate_hits (at, rule, attempted, place, org_id, agent_id, person_id, wakeup_id) VALUES (${at}, ${rule}, ${attempted}, 'shared', 'fixture',
      'growth', ${wakeup === null ? null : "zoya"}, ${wakeup})`;
  yield* hit(NOW - 8 * DAY, "session.outside", "shell", "w-old");
  yield* hit(NOW - 2 * DAY, "session.outside", "shell", "w-1");
  yield* hit(NOW - 2 * DAY, "session.outside", "shell", "w-1");
  yield* hit(NOW - 3 * 3_600_000, "tool.shared", "avalon_memory_write", "w-2");
  yield* hit(NOW - 3_600_000, "tool.shared", "avalon_memory_write", "w-3");
  yield* hit(NOW - 60_000, "role", "avalon.work.cash", null);
  yield* sql`INSERT INTO avalon_gate_hits (at, rule, attempted, place, org_id, agent_id, person_id, wakeup_id) VALUES (${NOW}, 'role', 'avalon.work.cash', 'member', 'other',
    'growth-2', NULL, NULL)`;
});

const withTables = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    yield* tables;
    return yield* effect;
  });

it.effect(
  "groups a company's blocks by rule, attempt and place, most first, within the days asked, leaving out claims",
  () =>
    withTables(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const blocks = yield* AvalonBlocks.AvalonBlocks;
        const orgId = AvalonOrgId.make("fixture");
        for (const _ of [1, 2, 3])
          yield* blocks.record({
            orgId,
            rule: "memory.claim",
            attempted: "memory_write",
            place: "shared",
          });
        const [claimCount] = yield* sql<{ count: number }>`
          SELECT COUNT(*) AS count FROM avalon_gate_hits
          WHERE org_id = ${orgId} AND rule = 'memory.claim'`;
        assert.strictEqual(claimCount?.count, 3);
        assert.deepStrictEqual(yield* blocks.top(orgId, 7), [
          { rule: "session.outside", attempted: "shell", place: "shared", detail: null, count: 2 },
          {
            rule: "tool.shared",
            attempted: "avalon_memory_write",
            place: "shared",
            detail: null,
            count: 2,
          },
          { rule: "role", attempted: "avalon.work.cash", place: "shared", detail: null, count: 1 },
        ]);
        assert.deepStrictEqual(
          (yield* blocks.top(orgId, 1)).map((one) => [one.rule, one.count]),
          [
            ["tool.shared", 2],
            ["role", 1],
          ],
        );
      }),
    ).pipe(Effect.provide(layer)),
);

it.effect("stores scoped direct chat and release time, and distinguishes the detail buckets", () =>
  withTables(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const blocks = yield* AvalonBlocks.AvalonBlocks;
      const orgId = AvalonOrgId.make("fixture");
      const chatId = AvalonChatId.make("chat-a");
      const role = {
        orgId,
        chatId,
        rule: "role",
        attempted: "avalon.host.status",
        place: "member",
      } as const;
      yield* blocks.record({ ...role, detail: "owner_level" });
      yield* blocks.record({ ...role, detail: "org_owner_co_owner" });
      yield* blocks.record({
        ...role,
        chatId: AvalonChatId.make("unknown-chat"),
        detail: "owner_level",
      });
      yield* blocks.record({
        ...role,
        chatId: AvalonChatId.make("private-chat"),
        detail: "owner_level",
      });
      yield* blocks.record({
        orgId,
        chatId,
        rule: "hold.check_in",
        detail: "check_in_notice",
        attempted: "notice",
        place: "chat",
        releaseAt: NOW + DAY,
        wakeupId: "w-3",
      });
      const stored = yield* sql<{
        chatId: string | null;
        detail: string | null;
        releaseAt: number | null;
        wakeupId: string | null;
      }>`SELECT chat_id AS "chatId", detail, release_at AS "releaseAt", wakeup_id AS "wakeupId"
        FROM avalon_gate_hits WHERE org_id = ${orgId} AND chat_id = ${chatId}
        ORDER BY rowid DESC`;
      assert.deepStrictEqual(stored, [
        { chatId, detail: "check_in_notice", releaseAt: NOW + DAY, wakeupId: "w-3" },
        { chatId, detail: "org_owner_co_owner", releaseAt: null, wakeupId: null },
        { chatId, detail: "owner_level", releaseAt: null, wakeupId: null },
      ]);
      const privateStored = yield* sql`SELECT 1 FROM avalon_gate_hits
        WHERE org_id = ${orgId} AND chat_id = 'private-chat'`;
      assert.isEmpty(privateStored);
      const groups = yield* blocks.top(orgId, 7);
      assert.deepStrictEqual(
        groups
          .filter((row) => row.rule === "role" && row.attempted === "avalon.host.status")
          .map((row) => [row.detail, row.count]),
        [
          ["owner_level", 3],
          ["org_owner_co_owner", 1],
        ],
      );
    }),
  ).pipe(Effect.provide(layer)),
);

it("has words for every rule the ledger accepts", () => {
  assert.sameMembers(Object.keys(AVALON_BLOCK_RULES), [...AVALON_BLOCK_RULE_IDS]);
  for (const [, codes] of Object.entries(AVALON_BLOCK_DETAIL_CODES)) {
    for (const code of codes) {
      assert.isAtMost(code.length, 48);
    }
  }
  for (const rule of AVALON_BLOCK_RULE_IDS) {
    assert.notStrictEqual(AVALON_BLOCK_RULES[rule].name, rule);
    assert.isNotEmpty(AVALON_BLOCK_RULES[rule].stops);
  }
});

it("allows only approved codes for the ledger's descriptive fields", () => {
  expectTypeOf<string>().not.toExtend<AvalonBlocks.BlockHit["rule"]>();
  expectTypeOf<string>().not.toExtend<AvalonBlocks.BlockHit["attempted"]>();
  expectTypeOf<string>().not.toExtend<AvalonBlocks.BlockHit["place"]>();
  expectTypeOf<string>().not.toExtend<AvalonBlocks.BlockHit["detail"]>();
  expectTypeOf<keyof AvalonBlocks.BlockHit>().toEqualTypeOf<
    | "rule"
    | "attempted"
    | "place"
    | "orgId"
    | "agentId"
    | "personId"
    | "wakeupId"
    | "chatId"
    | "detail"
    | "releaseAt"
    | "threadId"
  >();
});
