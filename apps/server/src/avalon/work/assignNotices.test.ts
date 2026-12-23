import { assert, it } from "@effect/vitest";
import { AvalonAgentId, AvalonChatError, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { withoutBackgroundLoops } from "../backgroundLoops.ts";
import * as ChatRepository from "../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import {
  movedNotices,
  TASK_NEWS,
  taskNewsBanner,
  tellHolding,
  tellOnTasks,
} from "./assignNotices.ts";
import { byId } from "./recordRows.ts";

const orgId = AvalonOrgId.make("org-notices");
const lead = AvalonAgentId.make("lead");
const mate = AvalonPersonId.make("mate");
const at = "2026-11-16T00:00:00.000Z";
const turn = { orgId, agentId: lead, wakeupId: "wake" };

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Midday, outside anyone's quiet hours: what is told goes now.
  yield* TestClock.setTime(Date.parse("2026-11-16T12:00:00.000Z"));
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Co', ${at})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
    VALUES ('owner', ${orgId}, 'owner', 'Owner', ${at}), (${mate}, ${orgId}, 'mate', 'Mate Invented', ${at})`;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES (${lead}, ${orgId}, 'Lead', 'lead', 'owner', ${at})`;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
    VALUES ('owner-chat', ${orgId}, 'direct', ${`owner:${lead}`}, 0, ${at})`;
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json,
      worker_projects_json, owner_chat_id)
    VALUES (${lead}, ${orgId}, 'Lead', 0, '{}', '[]', 'owner-chat')`;
  // The lead may message the teammate.
  yield* sql`INSERT INTO avalon_lead_access (org_id, agent_id, person_id, granted_by, granted_at)
    VALUES (${orgId}, ${lead}, ${mate}, 'owner', 0)`;
  yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
    VALUES (${orgId}, 'work', 'Work', 'W', 1, 0) ON CONFLICT DO NOTHING`;
  yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
      owner_id, created_by_kind, origin_key, created_at, updated_at)
    VALUES (${orgId}, 'r-W-1', 'work', 'W-1', 'Invented secret plan', 'person', ${mate}, 'agent',
      'r-W-1', 0, 0)`;
  const row = (yield* byId(orgId, "r-W-1"))!;
  return [{ personId: mate, kind: "given" as const, row, why: null }];
});

const posted = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return (yield* sql<{ body: string }>`SELECT body FROM avalon_messages WHERE org_id = ${orgId}
    ORDER BY created_at`).map(({ body }) => body);
});

const banners = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ holdId: string; chatId: string }>`SELECT hold_id AS "holdId",
      chat_id AS "chatId" FROM avalon_held_posts
    WHERE org_id = ${orgId} AND person_id = ${mate} AND delivered_at IS NULL
      AND substr(kind, 1, ${TASK_NEWS.length}) = ${TASK_NEWS}
    ORDER BY held_at`;
});

/** A chat service whose `createDirect` always fails, counting its tries, with every log kept. */
const harness = (logs: Array<unknown>, tries: { count: number }) =>
  Layer.mergeAll(
    ChatRepository.layer,
    Layer.mock(AvalonChatService)({
      createDirect: () =>
        Effect.suspend(() => {
          tries.count += 1;
          return Effect.fail(
            new AvalonChatError({ reason: "unavailable", message: "Invented outage." }),
          );
        }),
    }),
    Logger.layer([Logger.make((entry) => void logs.push(entry.message))]),
  ).pipe(
    Layer.provideMerge(AvalonPersistence.layer),
    Layer.provideMerge(makeMigratedSqliteLayer()),
    Layer.provide(withoutBackgroundLoops),
  );

it.effect(
  "task news with no chat to open goes as their task banner, once, and they are told",
  () => {
    const logs: Array<unknown> = [];
    const tries = { count: 0 };
    return Effect.gen(function* () {
      const notices = yield* seed;
      for (const _retry of [1, 2]) {
        const { told } = yield* tellHolding(turn, notices);
        assert.deepStrictEqual([...told], [mate]);
      }
      assert.strictEqual(tries.count, 2);
      assert.deepStrictEqual(yield* posted, []);
      const held = yield* banners;
      assert.strictEqual(held.length, 1);
      assert.strictEqual(held[0]!.chatId, "");
      const banner = yield* taskNewsBanner(
        orgId,
        held.map(({ holdId }) => holdId),
      );
      assert.deepInclude(banner, {
        personId: mate,
        body: "Lead gave you Invented secret plan",
        gives: true,
        tasks: ["W-1"],
      });
    }).pipe(Effect.provide(harness(logs, tries)));
  },
);

it.effect("task news posted in their chat holds no banner", () => {
  const logs: Array<unknown> = [];
  const tries = { count: 0 };
  return Effect.gen(function* () {
    const notices = yield* seed;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
      VALUES ('mate-chat', ${orgId}, 'direct', ${`${mate}:${lead}`}, 0, ${at})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
      VALUES ('mate-chat-mate', ${orgId}, 'mate-chat', 'person', ${mate}, 'member', ${at})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
      VALUES ('mate-chat-lead', ${orgId}, 'mate-chat', 'agent', ${lead}, 'member', ${at})`;
    const { told } = yield* tellHolding(turn, notices);
    assert.deepStrictEqual([...told], [mate]);
    assert.strictEqual(tries.count, 0);
    const [body] = yield* posted;
    assert.include(body ?? "", "W-1 Invented secret plan");
    assert.deepStrictEqual(yield* banners, []);
  }).pipe(Effect.provide(harness(logs, tries)));
});

it.effect("task news with neither a chat nor a banner says so by ids only and tells no one", () => {
  const logs: Array<unknown> = [];
  const tries = { count: 0 };
  return Effect.gen(function* () {
    const notices = yield* seed;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TRIGGER fixture_no_holds BEFORE INSERT ON avalon_held_posts
      BEGIN SELECT RAISE(ABORT, 'invented hold failure'); END`;
    const { told } = yield* tellHolding(turn, notices);
    assert.strictEqual(told.size, 0);
    assert.deepStrictEqual(yield* posted, []);
    const said = JSON.stringify(logs);
    assert.include(said, "couldn't open a chat");
    assert.include(said, "couldn't hold task news");
    assert.include(said, orgId);
    assert.include(said, mate);
    for (const secret of ["Mate Invented", "Invented secret plan", "W-1"])
      assert.notInclude(said, secret);
  }).pipe(Effect.provide(harness(logs, tries)));
});

it.effect("a changed due date, and its undo, says the new date and the old one", () => {
  const logs: Array<unknown> = [];
  return Effect.gen(function* () {
    const [notice] = yield* seed;
    const due = (day: string) => ({
      ...notice!.row,
      dueAt: Date.parse(`${day}T06:00:00.000Z`),
      dueAllDay: 1,
    });
    const [january, march] = [due("2027-01-08"), due("2027-03-15")];
    const moved = (change: string, before: typeof january, after: typeof january) =>
      tellOnTasks(
        { orgId, personId: AvalonPersonId.make("owner"), agentId: null, change },
        movedNotices(before, after),
      );
    const said = Effect.gen(function* () {
      const held = yield* banners;
      return (yield* taskNewsBanner(
        orgId,
        held.map(({ holdId }) => holdId),
      ))?.body;
    });
    yield* moved("move", january, march);
    assert.strictEqual(
      yield* said,
      "Owner updated Invented secret plan: due Mon 15 Mar, was Fri 8 Jan",
    );
    yield* moved("undo", march, january);
    assert.strictEqual(
      yield* said,
      "Owner updated Invented secret plan: due Fri 8 Jan, was Mon 15 Mar",
    );
  }).pipe(Effect.provide(harness(logs, { count: 0 })));
});

it.effect("a task an agent gave because someone asked names who asked, via the agent", () => {
  const logs: Array<unknown> = [];
  const tries = { count: 0 };
  return Effect.gen(function* () {
    const notices = yield* seed;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
      VALUES ('mate-chat', ${orgId}, 'direct', ${`${mate}:${lead}`}, 0, ${at})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
      VALUES ('mate-chat-mate', ${orgId}, 'mate-chat', 'person', ${mate}, 'member', ${at})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
      VALUES ('mate-chat-lead', ${orgId}, 'mate-chat', 'agent', ${lead}, 'member', ${at})`;
    yield* sql`INSERT INTO avalon_record_changes (org_id, record_id, rev, at, actor_kind, actor_id, via,
        kind, fields_json, asked_by_person_id)
      VALUES (${orgId}, 'r-W-1', ${notices[0]!.row.rev}, 0, 'agent', ${lead}, 'lead', 'updated',
        '[]', 'owner')`;
    yield* tellHolding(turn, notices);
    assert.deepStrictEqual(yield* posted, ["Owner, via Lead, gave you W-1 Invented secret plan."]);
  }).pipe(Effect.provide(harness(logs, tries)));
});
