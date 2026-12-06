import { assert, it } from "@effect/vitest";
import { expectTypeOf } from "vite-plus/test";
import {
  KIN_BLOCK_DETAIL_CODES,
  KIN_BLOCK_RULE_IDS,
  KinChatId,
  KinOrgId,
} from "@t3tools/contracts";
import {
  KIN_BLOCK_DETAILS,
  KIN_BLOCK_RULES,
  kinBlockRule,
} from "../../../../../packages/client-runtime/src/kin/kinBlockRules.ts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as Sqlite from "../../persistence/Sqlite.ts";
import { KinSealed } from "../replay/sealed.ts";
import * as KinBlocks from "./KinBlocks.ts";

it.effect("swallows an insert failure without changing the caller's refusal", () =>
  Effect.gen(function* () {
    const orgId = KinOrgId.make("fixture");
    const sqlFailure = yield* Effect.exit((yield* KinBlocks.KinBlocks).top(orgId, 1));
    assert.isTrue(Exit.isFailure(sqlFailure));
    const refusal = "fixture refusal";
    const result = yield* (yield* KinBlocks.KinBlocks)
      .record({ rule: "role", attempted: "kin.blocks.top", place: "member", orgId })
      .pipe(Effect.andThen(Effect.fail(refusal)), Effect.flip);
    assert.strictEqual(result, refusal);
  }).pipe(Effect.provide(KinBlocks.layer.pipe(Layer.provide(Sqlite.layerMemory)))),
);

const layer = Layer.provideMerge(KinBlocks.layer, Sqlite.layerMemory);
const DAY = 86_400_000;
const NOW = 30 * DAY;
const tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE kin_gate_hits (at INTEGER NOT NULL, rule TEXT NOT NULL,
    attempted TEXT NOT NULL, place TEXT NOT NULL, org_id TEXT NOT NULL, agent_id TEXT,
    person_id TEXT, wakeup_id TEXT, chat_id TEXT, detail TEXT, release_at INTEGER)`;
  yield* sql`CREATE TABLE kin_agents (agent_id TEXT PRIMARY KEY, org_id TEXT, display_name TEXT)`;
  yield* sql`CREATE TABLE kin_people (person_id TEXT PRIMARY KEY, org_id TEXT, display_name TEXT)`;
  yield* sql`CREATE TABLE kin_wakeups (org_id TEXT, wakeup_id TEXT, agent_id TEXT, event_ids TEXT)`;
  yield* sql`CREATE TABLE kin_events (event_id TEXT PRIMARY KEY, org_id TEXT, agent_id TEXT, wakeup_id TEXT, json TEXT)`;
  yield* sql`CREATE TABLE kin_messages (message_id TEXT PRIMARY KEY, org_id TEXT, chat_id TEXT,
    source_wakeup_id TEXT)`;
  yield* sql`INSERT INTO kin_agents VALUES ('growth', 'fixture', 'Growth'), ('growth-2', 'other', 'Other')`;
  yield* sql`INSERT INTO kin_people VALUES ('zoya', 'fixture', 'Zoya')`;
  yield* sql`CREATE TABLE kin_chats (org_id TEXT, chat_id TEXT, PRIMARY KEY (org_id, chat_id))`;
  yield* sql`INSERT INTO kin_chats VALUES ('fixture', 'chat-a'), ('fixture', 'chat-b'), ('other', 'private-chat')`;
  // w-1 was asked in chat-a; w-2 replied in chat-a; w-3 belongs to chat-b.
  yield* sql`INSERT INTO kin_events VALUES ('e-1', 'fixture', 'growth', 'w-1', '{"chatId":"chat-a"}'),
    ('e-3', 'fixture', 'growth', 'w-3', '{"chatId":"chat-b"}'),
    ('e-4', 'fixture', 'growth', NULL, '{"chatId":"chat-a"}'),
    ('e-other', 'other', 'growth', NULL, '{"chatId":"chat-b"}')`;
  yield* sql`INSERT INTO kin_wakeups VALUES ('fixture', 'w-4', 'growth', '["e-4","e-other"]')`;
  yield* sql`INSERT INTO kin_messages VALUES ('m-2', 'fixture', 'chat-a', 'w-2')`;
  const hit = (at: number, rule: string, attempted: string, wakeup: string | null) =>
    sql`INSERT INTO kin_gate_hits (at, rule, attempted, place, org_id, agent_id, person_id, wakeup_id) VALUES (${at}, ${rule}, ${attempted}, 'shared', 'fixture',
      'growth', ${wakeup === null ? null : "zoya"}, ${wakeup})`;
  yield* hit(NOW - 8 * DAY, "session.outside", "shell", "w-old");
  yield* hit(NOW - 2 * DAY, "session.outside", "shell", "w-1");
  yield* hit(NOW - 2 * DAY, "session.outside", "shell", "w-1");
  yield* hit(NOW - 3 * 3_600_000, "tool.shared", "kin_memory_write", "w-2");
  yield* hit(NOW - 3_600_000, "tool.shared", "kin_memory_write", "w-3");
  yield* hit(NOW - 60_000, "role", "kin.work.cash", null);
  yield* sql`INSERT INTO kin_gate_hits (at, rule, attempted, place, org_id, agent_id, person_id, wakeup_id) VALUES (${NOW}, 'role', 'kin.work.cash', 'member', 'other',
    'growth-2', NULL, NULL)`;
});

const withTables = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    yield* tables;
    return yield* effect;
  });

it.effect("leaves existing block history unchanged in sealed replay", () =>
  withTables(
    Effect.gen(function* () {
      const blocks = yield* KinBlocks.KinBlocks;
      const orgId = KinOrgId.make("fixture");
      const hit = { orgId, rule: "hold.turn_hours", attempted: "turn", place: "chat" } as const;
      const before = yield* blocks.top(orgId, 7);
      const buffered: Array<KinBlocks.BlockHit> = [];
      const sealed = Effect.provideService(KinSealed, { takenAt: NOW });
      yield* blocks.record(hit).pipe(sealed);
      yield* blocks.record(hit).pipe(Effect.provideService(KinBlocks.heldBlocks, buffered), sealed);
      assert.deepStrictEqual(yield* blocks.top(orgId, 7), before);
      assert.isEmpty(buffered);
    }),
  ).pipe(Effect.provide(layer)),
);

it.effect(
  "groups a company's blocks by rule, attempt and place, most first, within the days asked, leaving out claims",
  () =>
    withTables(
      Effect.gen(function* () {
        const blocks = yield* KinBlocks.KinBlocks;
        const orgId = KinOrgId.make("fixture");
        for (const _ of [1, 2, 3])
          yield* blocks.record({
            orgId,
            rule: "memory.claim",
            attempted: "memory_write",
            place: "shared",
          });
        assert.lengthOf(
          (yield* blocks.recent(orgId, { days: 7, limit: 50, rule: "memory.claim" })).rows,
          3,
        );
        assert.deepStrictEqual(yield* blocks.top(orgId, 7), [
          { rule: "session.outside", attempted: "shell", place: "shared", detail: null, count: 2 },
          {
            rule: "tool.shared",
            attempted: "kin_memory_write",
            place: "shared",
            detail: null,
            count: 2,
          },
          { rule: "role", attempted: "kin.work.cash", place: "shared", detail: null, count: 1 },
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

it.effect(
  "pages a company's recent blocks newest first, with names, filters and a chat's turns",
  () =>
    withTables(
      Effect.gen(function* () {
        const blocks = yield* KinBlocks.KinBlocks;
        const orgId = KinOrgId.make("fixture");
        const all = yield* blocks.recent(orgId, { days: 7, limit: 50 });
        assert.deepStrictEqual(
          all.rows.map((one) => one.wakeupId),
          [null, "w-3", "w-2", "w-1", "w-1"],
        );
        assert.include(all.rows[1], {
          agentName: "Growth",
          personName: "Zoya",
          at: NOW - 3_600_000,
        });
        assert.isNull(all.next);

        const seen: Array<string | null> = [];
        let before: { at: number; seq: number } | undefined;
        for (;;) {
          const page = yield* blocks.recent(orgId, { days: 7, limit: 2, before });
          seen.push(...page.rows.map((one) => one.wakeupId));
          if (page.next === null) break;
          before = page.next;
        }
        assert.deepStrictEqual(seen, [null, "w-3", "w-2", "w-1", "w-1"]);

        const chat = yield* blocks.recent(orgId, { days: 7, limit: 50, chatId: "chat-a" });
        assert.deepStrictEqual(
          chat.rows.map((one) => one.wakeupId),
          ["w-2", "w-1", "w-1"],
        );
        const one = yield* blocks.recent(orgId, {
          days: 7,
          limit: 50,
          rule: "tool.shared",
          wakeupId: "w-3",
        });
        assert.deepStrictEqual(
          one.rows.map((row) => row.wakeupId),
          ["w-3"],
        );
        const other = yield* blocks.recent(KinOrgId.make("other"), { days: 7, limit: 50 });
        assert.deepStrictEqual(
          other.rows.map((row) => [row.agentName, row.place]),
          [["Other", "member"]],
        );
      }),
    ).pipe(Effect.provide(layer)),
);

it.effect("keeps a budget block in its chat after the queue releases the turn's events", () =>
  withTables(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const blocks = yield* KinBlocks.KinBlocks;
      const orgId = KinOrgId.make("fixture");
      yield* sql`INSERT INTO kin_gate_hits (at, rule, attempted, place, org_id, agent_id, person_id, wakeup_id) VALUES (${NOW}, 'cap.daily', 'turn', 'owner', 'fixture',
        'growth', NULL, 'w-4')`;
      const inChat = (chatId: string) => blocks.recent(orgId, { days: 7, limit: 50, chatId });
      assert.include(
        (yield* inChat("chat-a")).rows.map((row) => row.wakeupId),
        "w-4",
      );
      assert.notInclude(
        (yield* inChat("chat-b")).rows.map((row) => row.wakeupId),
        "w-4",
      );
    }),
  ).pipe(Effect.provide(layer)),
);

it.effect("stores scoped direct chat and release time, and distinguishes the detail buckets", () =>
  withTables(
    Effect.gen(function* () {
      const blocks = yield* KinBlocks.KinBlocks;
      const orgId = KinOrgId.make("fixture");
      const chatId = KinChatId.make("chat-a");
      const role = {
        orgId,
        chatId,
        rule: "role",
        attempted: "kin.blocks.top",
        place: "member",
      } as const;
      yield* blocks.record({ ...role, detail: "owner_level" });
      yield* blocks.record({ ...role, detail: "org_owner_co_owner" });
      yield* blocks.record({
        ...role,
        chatId: KinChatId.make("unknown-chat"),
        detail: "owner_level",
      });
      yield* blocks.record({
        ...role,
        chatId: KinChatId.make("private-chat"),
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
      const inChat = (id: KinChatId) => blocks.recent(orgId, { days: 7, limit: 50, chatId: id });
      const recent = yield* inChat(chatId);
      assert.deepStrictEqual(
        recent.rows.slice(0, 3).map((row) => ({
          chatId: row.chatId,
          detail: row.detail,
          releaseAt: row.releaseAt,
          wakeupId: row.wakeupId,
        })),
        [
          { chatId, detail: "check_in_notice", releaseAt: NOW + DAY, wakeupId: "w-3" },
          { chatId, detail: "org_owner_co_owner", releaseAt: null, wakeupId: null },
          { chatId, detail: "owner_level", releaseAt: null, wakeupId: null },
        ],
      );
      assert.deepStrictEqual(
        (yield* inChat(KinChatId.make("chat-b"))).rows.map((row) => row.rule),
        ["tool.shared"],
      );
      assert.isEmpty((yield* inChat(KinChatId.make("private-chat"))).rows);
      const selected = yield* blocks.recent(orgId, {
        rule: "role",
        detail: "org_owner_co_owner",
        days: 7,
        limit: 50,
      });
      assert.strictEqual(selected.rows.length, 1);
      const groups = yield* blocks.top(orgId, 7);
      assert.deepStrictEqual(
        groups
          .filter((row) => row.rule === "role" && row.attempted === "kin.blocks.top")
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
  assert.sameMembers(Object.keys(KIN_BLOCK_RULES), [...KIN_BLOCK_RULE_IDS]);
  for (const [rule, codes] of Object.entries(KIN_BLOCK_DETAIL_CODES)) {
    assert.sameMembers(Object.keys(KIN_BLOCK_DETAILS[rule as keyof typeof KIN_BLOCK_DETAILS]), [
      ...codes,
    ]);
    for (const code of codes) {
      assert.isAtMost(code.length, 48);
      assert.notStrictEqual(kinBlockRule(rule, code).name, rule);
    }
  }
  for (const rule of KIN_BLOCK_RULE_IDS) {
    assert.notStrictEqual(kinBlockRule(rule).name, rule);
    assert.isNotEmpty(kinBlockRule(rule).stops);
  }
});

it("allows only approved codes for the ledger's descriptive fields", () => {
  expectTypeOf<string>().not.toExtend<KinBlocks.BlockHit["rule"]>();
  expectTypeOf<string>().not.toExtend<KinBlocks.BlockHit["attempted"]>();
  expectTypeOf<string>().not.toExtend<KinBlocks.BlockHit["place"]>();
  expectTypeOf<string>().not.toExtend<KinBlocks.BlockHit["detail"]>();
  expectTypeOf<keyof KinBlocks.BlockHit>().toEqualTypeOf<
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
