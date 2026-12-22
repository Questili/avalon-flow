// Loaded first: the chat and trigger modules import each other.
import "../chat/AvalonChatService.ts";
import { assert, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import {
  AVALON_CHOICE_CARD_TTL_MS,
  AVALON_PULSE_LATER_SENSES,
  AvalonChatError,
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonPulseEvent,
  type AvalonPulseScreenRead,
  AvalonRecordKey,
  AvalonWaitingId,
  AvalonWidgetId,
  type AvalonOpenEvent,
  type AvalonOpenRead,
  avalonChatWaiting,
  avalonOpenApply,
  avalonPulseApply,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonChatHub from "../chat/AvalonChatHub.ts";
import * as AvalonChatRepository from "../chat/AvalonChatRepository.ts";
import { waitingFor } from "../chat/AvalonChatService.ts";
import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import * as RefreshHub from "../chat/AvalonRefreshHub.ts";
import { carriesEntry } from "../connections/ConnectionRows.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import * as AvalonPulse from "../pulse/AvalonPulse.ts";
import { liveHolds } from "../pulse/holds.ts";
import * as Pulse from "../pulse/people.ts";
import { LOOKED_AFTER_SENSES } from "../pulse/senses/deals.ts";
import * as AvalonRecords from "../work/AvalonRecords.ts";
import * as Work from "../work/ownerWork.ts";
import { viewSees } from "../work/teamView.ts";
import * as AvalonOpen from "./AvalonOpen.ts";
import * as Open from "./people.ts";

// Invented company, people and tasks only: Ambermill.
const orgId = AvalonOrgId.make("ambermill");
const rhea = AvalonPersonId.make("rhea");
const meera = AvalonPersonId.make("meera");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 10, 19, 12);
const stamp = "2026-10-01T00:00:00.000Z";
const as = (personId: AvalonPersonId, org = orgId): ReadonlyArray<PersonIdentity> => [
  { _tag: "person", orgId: org, personId },
];

const identity = Layer.mock(AvalonIdentity)({
  owner: { _tag: "person" as const, orgId, personId: rhea },
  isAgentThread: () => false,
  isLeadThread: () => false,
});
const gate = Layer.mock(AvalonLevelGate)({
  ask: () => Effect.fail(new AvalonChatError({ reason: "unavailable", message: "No chat here." })),
});
const layer = Layer.mergeAll(AvalonChatHub.layer, AvalonRecords.layer).pipe(
  Layer.provideMerge(Layer.mergeAll(AvalonChatRepository.layer, RefreshHub.layer, identity, gate)),
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
);

const task = Effect.fn("test.task")(function* (
  key: string,
  owner: AvalonPersonId,
  dueAt: number,
  sensitive = 0,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, state, owner_kind,
      owner_id, due_at, sensitive, created_by_kind, created_by_id, origin_key, created_at,
      updated_at)
    VALUES (${orgId}, ${`r-${key}`}, 'work', ${key}, ${`Invented ${key}`}, 'doing', 'person',
      ${owner}, ${dueAt}, ${sensitive}, 'person', ${owner}, ${`origin-${key}`}, ${NOW - HOUR},
      ${NOW - HOUR})`;
});

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* TestClock.setTime(NOW);
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Ambermill', ${stamp})`;
  yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'UTC', '08:30', '18:00', '02:00', 0, 1, '09:00', '[]')`;
  for (const [person, access] of [
    [rhea, "owner"],
    [meera, "member"],
  ] as const)
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES (${person}, ${orgId}, ${person}, ${person}, ${stamp}, ${access})`;
  yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
    VALUES (${orgId}, 'work', 'work', 'W', 1, 0)`;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
    VALUES ('chat-meera', ${orgId}, 'team_group', 0, ${stamp})`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
      role, joined_at)
    VALUES ('member-meera', ${orgId}, 'chat-meera', 'person', ${meera}, 'member', ${stamp})`;
  // Rhea's sensitive late task: never anywhere in Meera's stream.
  yield* task("W-1", rhea, NOW - 2 * DAY, 1);
  yield* task("W-2", meera, NOW + HOUR);
});

const follow = Effect.fn("test.follow")(function* (people: ReadonlyArray<PersonIdentity>) {
  const events = yield* Queue.unbounded<AvalonOpenEvent>();
  const fiber = yield* Open.subscribe(people, { orgId }).pipe(
    Stream.runForEach((event) => Queue.offer(events, event)),
    Effect.forkScoped,
  );
  return Object.assign(events, { fiber });
});
const snapshotOf = Effect.fn("test.snapshot")(function* (events: Queue.Queue<AvalonOpenEvent>) {
  const first = yield* Queue.take(events);
  if (first._tag !== "snapshot") return yield* Effect.die(new Error("No first list."));
  return first.read;
});
const changeOf = Effect.fn("test.change")(function* (events: Queue.Queue<AvalonOpenEvent>) {
  const change = yield* Queue.take(events);
  if (change._tag !== "changed") return yield* Effect.die(new Error("No change."));
  return change;
});
const mentions = (read: AvalonOpenRead, key: string) => JSON.stringify(read.rows).includes(key);

it.effect("a card that starts waiting on her reaches her stream as only what moved", () =>
  Effect.scoped(
    Effect.gen(function* () {
      yield* seed;
      const events = yield* follow(as(meera));
      const first = yield* Queue.take(events);
      if (first._tag !== "snapshot") return yield* Effect.die(new Error("No first list."));
      assert.deepStrictEqual(
        first.read.rows.map((row) => row.id),
        ["task:W-2"],
      );
      assert.isFalse(mentions(first.read, "W-1"));

      const sql = yield* SqlClient.SqlClient;
      const item = {
        waitingId: AvalonWaitingId.make("wait-1"),
        orgId,
        personId: meera,
        chatId: AvalonChatId.make("chat-meera"),
        messageId: null,
        widgetId: null,
        reason: "mention" as const,
        createdAt: DateTime.formatIso(DateTime.makeUnsafe(NOW - HOUR)),
        resolvedAt: null,
        resolution: null,
      };
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`INSERT INTO avalon_waiting (waiting_id, org_id, person_id, chat_id, reason,
              created_at)
            VALUES (${item.waitingId}, ${orgId}, ${meera}, ${item.chatId}, 'mention',
              ${item.createdAt})`;
          yield* (yield* AvalonChatHub.AvalonChatHub).publish({
            type: "waiting.updated",
            orgId,
            item,
          });
        }),
      );
      const change = yield* Queue.take(events);
      if (change._tag !== "changed") return yield* Effect.die(new Error("No change."));
      assert.deepStrictEqual(
        change.updated.map((row) => row.id),
        ["waiting:wait-1"],
      );
      const fresh = yield* Open.read(as(meera), { orgId });
      assert.deepStrictEqual<unknown>(
        { ...avalonOpenApply(first.read, change), asOf: fresh.asOf },
        fresh,
      );
      assert.deepStrictEqual(fresh.counts, { needsYou: 2, waiting: 1, tasks: 1 });
      assert.isFalse(mentions(fresh, "W-1"));
    }),
  ).pipe(Effect.provide(layer)),
);

// Finance asks the owners to record a bill: Rhea's row, and Meera's to answer as co-owner.
it.effect(
  "an owner-level ask moves a co-owner's list live; a named one or a teammate's don't",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const zoya = AvalonPersonId.make("zoya");
        yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE person_id = ${meera}`;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES (${zoya}, ${orgId}, ${zoya}, ${zoya}, ${stamp}, 'member')`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
        VALUES ('chat-finance', ${orgId}, 'team_group', 0, ${stamp})`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
          person_id, role, joined_at)
        VALUES ('member-rhea', ${orgId}, 'chat-finance', 'person', ${rhea}, 'owner', ${stamp})`;
        const ask = (n: string, recipient: "owner_level" | "person") =>
          Effect.gen(function* () {
            yield* sql`INSERT INTO avalon_asks (org_id, ask_id, serial, agent_id, asker_chat_id,
              person_id, recipient, chat_id, widget_id, request_key, about_json, question, due_at,
              expires_at, asked_at, agent_name, person_name, chat_name, buttons_json, protected)
            VALUES (${orgId}, ${`ask-${n}`}, ${n === "a" ? 1 : 2}, 'finance', 'chat-finance',
              ${rhea}, ${recipient}, 'chat-finance', ${`choice:${n}`}, ${n}, '[]',
              'Record the Nimbus Hosting bill?', ${NOW + DAY}, ${NOW + 7 * DAY}, ${NOW},
              'Finance', 'Rhea', 'Finance', '[]', 1)`;
            return {
              waitingId: AvalonWaitingId.make(`wait-${n}`),
              orgId,
              personId: rhea,
              chatId: AvalonChatId.make("chat-finance"),
              messageId: null,
              widgetId: AvalonWidgetId.make(`choice:${n}`),
              reason: "question" as const,
              createdAt: DateTime.formatIso(DateTime.makeUnsafe(NOW)),
              resolvedAt: null,
              resolution: null,
            };
          });
        const owners = yield* ask("a", "owner_level");
        const named = yield* ask("b", "person");
        // Only a co-owner, and only for the ask to the owner level; never for her own row.
        assert.deepStrictEqual(
          [
            yield* Open.answersOwnersAsk(as(meera)[0]!, owners),
            yield* Open.answersOwnersAsk(as(meera)[0]!, named),
            yield* Open.answersOwnersAsk(as(zoya)[0]!, owners),
            yield* Open.answersOwnersAsk(as(rhea)[0]!, owners),
          ],
          [true, false, false, false],
        );

        const events = yield* follow(as(meera));
        const first = yield* snapshotOf(events);
        assert.isFalse(mentions(first, "wait-a"));
        yield* sql.withTransaction(
          Effect.gen(function* () {
            // Its card isn't drawn here: the row as stored, the change as the host publishes it.
            yield* sql`INSERT INTO avalon_waiting (waiting_id, org_id, person_id, chat_id, reason,
              created_at)
            VALUES (${owners.waitingId}, ${orgId}, ${rhea}, ${owners.chatId}, 'question',
              ${owners.createdAt})`;
            yield* (yield* AvalonChatHub.AvalonChatHub).publish({
              type: "waiting.updated",
              orgId,
              item: owners,
            });
          }),
        );
        const change = yield* changeOf(events);
        assert.include(
          change.updated.map((row) => row.id),
          "waiting:wait-a",
        );
        const fresh = yield* Open.read(as(meera), { orgId });
        assert.deepStrictEqual<unknown>(
          { ...avalonOpenApply(first, change), asOf: fresh.asOf },
          fresh,
        );
      }),
    ).pipe(Effect.provide(layer)),
);

it.effect("a session for another company's person ends not_found", () =>
  Effect.scoped(
    Effect.gen(function* () {
      yield* seed;
      const error = yield* Open.subscribe(as(meera, AvalonOrgId.make("elsewhere")), {
        orgId: AvalonOrgId.make("elsewhere"),
      }).pipe(Stream.runCollect, Effect.flip);
      assert.strictEqual(error.reason, "not_found");
    }),
  ).pipe(Effect.provide(layer)),
);

it.effect("a person removed while she watches has her stream end not_found", () =>
  Effect.scoped(
    Effect.gen(function* () {
      yield* seed;
      const events = yield* follow(as(meera));
      yield* snapshotOf(events);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_people SET removed_at = ${NOW} WHERE org_id = ${orgId}
        AND person_id = ${meera}`;
      yield* (yield* AvalonRecords.AvalonRecords).peopleMoved(orgId, [meera]);
      const error = yield* Fiber.join(events.fiber).pipe(Effect.flip);
      assert.strictEqual(error._tag === "AvalonChatError" && error.reason, "not_found");
    }),
  ).pipe(Effect.provide(layer)),
);

it.effect("an approval waiting on her leaves her stream when it lapses, nothing else moving", () =>
  Effect.scoped(
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      // Foreign keys are off while the card is seeded without its message and thread.
      yield* sql`PRAGMA foreign_keys = OFF`;
      yield* sql`INSERT INTO avalon_pending_actions (action_id, org_id, idempotency_key, kind,
          target_json, resolved_json, target_digest, nonce, revision, reason,
          requested_by_agent_id, requested_by_thread_id, provenance_json, required_approvers_json,
          state, created_at, updated_at, expires_at)
        VALUES ('act-1', ${orgId}, 'act-1', 'invented', '{}', '{}', 'd', 'n', 0, 'r', 'chief', 't',
          '{}', '[]', 'awaiting_approval', ${NOW - DAY}, ${NOW - DAY}, ${NOW + HOUR / 2})`;
      yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class,
          type, revision, state_json, awaiting_json, updated_at)
        VALUES ('g-1', ${orgId}, 'chat-meera', 'm-1', 'native', 'choice', 1,
          ${JSON.stringify({ actionId: "act-1" })}, '[]', ${stamp})`;
      yield* sql`INSERT INTO avalon_waiting (waiting_id, org_id, person_id, chat_id, widget_id,
          reason, created_at)
        VALUES ('wait-1', ${orgId}, ${meera}, 'chat-meera', 'g-1', 'approval', ${stamp})`;
      yield* sql`PRAGMA foreign_keys = ON`;
      const events = yield* follow(as(meera));
      const first = yield* snapshotOf(events);
      assert.include(
        first.rows.map((row) => row.id),
        "waiting:wait-1",
      );
      yield* TestClock.adjust(HOUR / 2);
      const change = yield* changeOf(events);
      assert.deepStrictEqual(change.removed, ["waiting:wait-1"]);
    }),
  ).pipe(Effect.provide(layer)),
);

it.effect("her day turns at her own midnight: a task coming into her week joins", () =>
  Effect.scoped(
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      // 17:30 in Kolkata: her day turns at 18:30 UTC, hours before the company's.
      yield* sql`UPDATE avalon_people SET time_zone = 'Asia/Kolkata' WHERE org_id = ${orgId}
        AND person_id = ${meera}`;
      // A week and three hours off now; inside the week, as Tasks counts it, by her midnight.
      yield* task("W-3", meera, NOW + 7 * DAY + 3 * HOUR);
      const events = yield* follow(as(meera));
      const first = yield* snapshotOf(events);
      assert.deepStrictEqual(
        first.rows.map((row) => row.id),
        ["task:W-2"],
      );
      yield* TestClock.adjust(6 * HOUR + 29 * 60_000);
      assert.strictEqual(yield* Queue.size(events), 0);
      yield* TestClock.adjust(60_000);
      const change = yield* changeOf(events);
      assert.include(
        change.updated.map((row) => row.id),
        "task:W-3",
      );
    }),
  ).pipe(Effect.provide(layer)),
);

it.effect("an owner's list the pulse moves shows its tick's facts, never an older tick's", () =>
  Effect.scoped(
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* AvalonPulse.tick(orgId, NOW - HOUR);
      // Late since that tick: the list opened after it shows its fact.
      yield* task("W-3", rhea, NOW - 2 * DAY);
      const events = yield* follow(as(rhea));
      let held = yield* snapshotOf(events);
      assert.isTrue(held.rows.some((row) => row.id.startsWith("fact:task_late:W-3:")));
      const next = Effect.gen(function* () {
        held = avalonOpenApply(held, yield* changeOf(events));
        const fresh = yield* Open.read(as(rhea), { orgId });
        assert.deepStrictEqual<unknown>({ ...held, asOf: fresh.asOf }, fresh);
      });

      // The pulse moves with no tick since: the older tick's facts would show W-3 as a bare task.
      yield* sql`UPDATE avalon_pulse_facts SET handled_by_kind = 'person', handled_by_id = ${rhea},
        handled_at = ${NOW} WHERE org_id = ${orgId}`;
      yield* (yield* RefreshHub.AvalonRefreshObserver).touch(orgId, "pulse");
      yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
      yield* next;

      yield* task("W-4", rhea, NOW - 2 * DAY);
      yield* AvalonPulse.tick(orgId, yield* Clock.currentTimeMillis);
      yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
      yield* next;
      assert.isTrue(held.rows.some((row) => row.id.startsWith("fact:task_late:W-4:")));
    }),
  ).pipe(Effect.provide(layer)),
);

it.effect(
  "shared per-tick Pulse and Open streams stay byte-identical to uncached reads across roles, privacy and bursts",
  () => {
    const fanOrg = AvalonOrgId.make("ambermill-fanout");
    const asFan = (personId: AvalonPersonId): ReadonlyArray<PersonIdentity> => [
      { _tag: "person", orgId: fanOrg, personId },
    ];
    const fanLayer = Layer.mergeAll(AvalonChatHub.layer, AvalonRecords.layer).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          AvalonChatRepository.layer,
          RefreshHub.layer,
          Layer.succeed(AvalonIdentity, {
            owner: { _tag: "person" as const, orgId: fanOrg, personId: rhea },
            isAgentThread: () => false,
            isLeadThread: () => false,
            resolve: () => Effect.succeed([]),
            resolveSession: () => Effect.succeed([]),
            isOwner: () => false,
          } as unknown as AvalonIdentity["Service"]),
          gate,
        ),
      ),
      Layer.provideMerge(AvalonEventQueue.layer),
      Layer.provideMerge(AvalonPersistence.layer),
      Layer.provideMerge(makeMigratedSqliteLayer()),
    );
    return Effect.scoped(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* TestClock.setTime(NOW);
        yield* sql`INSERT INTO avalon_orgs VALUES (${fanOrg}, 'Ambermill Fanout', ${stamp})`;
        yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
            dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
          VALUES (${fanOrg}, 'UTC', '08:30', '18:00', '02:00', 0, 1, '09:00', '[]')`;
        const zoya = AvalonPersonId.make("zoya");
        const arjun = AvalonPersonId.make("arjun");
        // Rhea = owner, Meera = co_owner, Zoya = member (Clients on, Money off), Arjun = member (no Clients, no Money).
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
            access, sees_clients, sees_money)
          VALUES (${rhea}, ${fanOrg}, 'rhea', 'Rhea', ${stamp}, 'owner', 1, 1),
                 (${meera}, ${fanOrg}, 'meera', 'Meera', ${stamp}, 'co_owner', 1, 1),
                 (${zoya}, ${fanOrg}, 'zoya', 'Zoya', ${stamp}, 'member', 1, 0),
                 (${arjun}, ${fanOrg}, 'arjun', 'Arjun', ${stamp}, 'member', 0, 0)`;
        for (const p of [rhea, meera, zoya, arjun])
          yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
            VALUES (${`session-${p}`}, ${fanOrg}, ${p}, 0)`;
        for (const [reg, prefix] of [
          ["work", "W"],
          ["clients", "C"],
          ["invoices", "INV"],
        ] as const)
          yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
            VALUES (${fanOrg}, ${reg}, ${reg}, ${prefix}, 1, 0) ON CONFLICT DO NOTHING`;
        const fanTask = (key: string, owner: AvalonPersonId, dueAt: number, sensitive = 0) =>
          sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, state, owner_kind,
              owner_id, due_at, sensitive, created_by_kind, created_by_id, origin_key, created_at,
              updated_at)
            VALUES (${fanOrg}, ${`r-${key}`}, 'work', ${key}, ${`Invented ${key}`}, 'doing', 'person',
              ${owner}, ${dueAt}, ${sensitive}, 'person', ${owner}, ${`origin-${key}`}, ${NOW - HOUR},
              ${NOW - HOUR})`;
        // Rhea's private late task, Meera's task, private client + overdue invoice, shared task, Zoya's task.
        yield* fanTask("W-1", rhea, NOW - 2 * DAY, 1);
        yield* fanTask("W-2", meera, NOW + HOUR);
        yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, state,
            owner_kind, owner_id, sensitive, created_by_kind, created_by_id, origin_key, created_at,
            updated_at)
          VALUES (${fanOrg}, 'c-priv', 'clients', 'C-1', 'Secret Client', 'open', 'person', ${rhea},
            1, 'person', ${rhea}, 'origin-c-priv', ${NOW - 30 * DAY}, ${NOW - 30 * DAY})`;
        yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, state,
            owner_kind, owner_id, party_id, due_at, amount_minor, currency, created_by_kind,
            created_by_id, origin_key, fields_json, created_at, updated_at)
          VALUES (${fanOrg}, 'inv-1', 'invoices', 'INV-1', 'Secret Retainer', 'waiting', 'person',
            ${rhea}, 'c-priv', ${NOW - 5 * DAY}, 5000000, 'INR', 'person', ${rhea}, 'origin-inv-1',
            ${JSON.stringify({ number: "INV/1" })}, ${NOW - 20 * DAY}, ${NOW - 20 * DAY})`;
        // Shared task visible to everyone on the team (`Work.share`), initially due next month.
        yield* fanTask("W-3", rhea, NOW + 30 * DAY);
        yield* Work.share(asFan(rhea), {
          orgId: fanOrg,
          keys: [AvalonRecordKey.make("W-3")],
          shared: true,
        });
        yield* fanTask("W-4", zoya, NOW + 2 * DAY);
        // Scope-gated task W-5 (dept-design) and prospect client C-2 (Clients scope + sees_clients).
        yield* sql`INSERT INTO avalon_scopes (org_id, scope_id, kind, label, ref_id, created_at)
          VALUES (${fanOrg}, 'dept-design', 'dept', 'Design', 'design', 0),
                 (${fanOrg}, 'place-clients', 'dept', 'Clients', 'clients', 0)`;
        yield* sql`INSERT INTO avalon_scope_members (org_id, scope_id, person_id, role, granted_at, granted_by)
          VALUES (${fanOrg}, 'dept-design', ${zoya}, 'member', 0, ${rhea}),
                 (${fanOrg}, 'place-clients', ${zoya}, 'member', 0, ${rhea})`;
        yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, state, owner_kind,
            owner_id, due_at, sensitive, created_by_kind, created_by_id, origin_key, created_at,
            updated_at, scope_id)
          VALUES (${fanOrg}, 'r-W-5', 'work', 'W-5', 'Invented Design review', 'doing', 'person',
            ${rhea}, ${NOW - 2 * DAY}, 0, 'person', ${rhea}, 'origin-W-5', ${NOW - HOUR},
            ${NOW - HOUR}, 'dept-design')`;
        yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, state,
            category, owner_kind, owner_id, sensitive, created_by_kind, created_by_id, origin_key,
            created_at, updated_at, scope_id)
          VALUES (${fanOrg}, 'c-zoya', 'clients', 'C-2', 'Zoya Client', 'open', 'prospect',
            'person', ${zoya}, 0, 'person', ${rhea}, 'origin-c-zoya', ${NOW - 30 * DAY},
            ${NOW - 30 * DAY}, 'place-clients')`;
        // Two waiting cards for Zoya: one open question (must stay), one settled raise_widget_id (must drop).
        yield* sql`PRAGMA foreign_keys = OFF`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
          VALUES ('chat-zoya', ${fanOrg}, 'team_group', 0, ${stamp})`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
            role, joined_at)
          VALUES ('m-zoya', ${fanOrg}, 'chat-zoya', 'person', ${zoya}, 'member', ${stamp})`;
        for (const wid of ["wdg-open", "wdg-settled"] as const) {
          yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class,
              type, revision, state_json, awaiting_json, updated_at)
            VALUES (${wid}, ${fanOrg}, 'chat-zoya', ${`msg-${wid}`}, 'native', 'choice', 1,
              '{}', '[]', ${stamp})`;
        }
        yield* sql`INSERT INTO avalon_waiting (waiting_id, org_id, person_id, chat_id, message_id,
            widget_id, reason, created_at)
          VALUES ('wt-open', ${fanOrg}, ${zoya}, 'chat-zoya', NULL, 'wdg-open', 'decision', ${stamp}),
                 ('wt-settled', ${fanOrg}, ${zoya}, 'chat-zoya', NULL, 'wdg-settled', 'decision', ${stamp})`;
        yield* sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id, chat_id, kind,
            widget_id, raise_widget_id, question, safe, asked_at, due_at, act_at, state)
          VALUES ('q-open', ${fanOrg}, 'agent-chief', ${zoya}, 'chat-zoya', 'choice',
            'wdg-open', NULL, 'Still open?', 1, ${NOW - HOUR}, ${NOW + DAY}, ${NOW + DAY}, 'open'),
                 ('q-settled', ${fanOrg}, 'agent-chief', ${zoya}, 'chat-zoya', 'choice',
            NULL, 'wdg-settled', 'Already answered', 1, ${NOW - HOUR}, ${NOW + DAY}, ${NOW + DAY}, 'answered')`;
        yield* sql`PRAGMA foreign_keys = ON`;

        const viewers = [
          { name: "rhea", id: rhea },
          { name: "meera", id: meera },
          { name: "zoya", id: zoya },
          { name: "arjun", id: arjun },
        ] as const;
        const acceptSenses = AVALON_PULSE_LATER_SENSES;
        const pulseInput = {
          orgId: fanOrg,
          includeHandled: true,
          tasksNeedsYou: true,
          acceptSenses,
        } as const;

        // Pre-change origin/main SQL oracles for visibleTo (unfiltered avalon_records + JS register check)
        // and settledWaiting (original correlated subqueries) so differential proof does not only
        // compare our cache against our own rewritten queries.
        const mainVisibleWorkRecordIds = Effect.fn("test.mainVisibleWorkRecordIds")(function* (
          personId: AvalonPersonId,
          at: number,
        ) {
          const sensed = yield* AvalonPulse.sense(fanOrg, at);
          const candidateIds = [
            ...new Set(
              sensed
                .filter(
                  (fact) =>
                    fact.family === "work" &&
                    fact.sense !== "holder_removed" &&
                    !LOOKED_AFTER_SENSES.has(fact.sense) &&
                    !fact.sensitive &&
                    fact.subject.recordId !== undefined,
                )
                .map((fact) => fact.subject.recordId!),
            ),
          ];
          const seen = new Set<string>();
          if (candidateIds.length > 0) {
            const rows = yield* sql<{ recordId: string; registerId: string }>`SELECT
                r.record_id AS "recordId", r.register_id AS "registerId"
              FROM avalon_records r WHERE r.org_id = ${fanOrg}
                AND r.record_id IN ${sql.in(candidateIds)}
                AND ${viewSees(sql, [personId])}
              ORDER BY r.record_id`;
            for (const row of rows)
              if (row.registerId === "work" || row.registerId === "milestones")
                seen.add(row.recordId);
          }
          return [...seen].toSorted();
        });
        const mainSettledWaitingIds = Effect.fn("test.mainSettledWaitingIds")(function* (
          personId: AvalonPersonId,
          at: number,
        ) {
          const items = (yield* waitingFor(
            { _tag: "person", orgId: fanOrg, personId },
            { others: true },
          )).filter(avalonChatWaiting);
          const ids = items.filter((item) => item.widgetId !== null).map((item) => item.waitingId);
          if (ids.length === 0) return [] as ReadonlyArray<string>;
          const rows = yield* sql<{ waitingId: string; reason: string | null }>`SELECT
              w.waiting_id AS "waitingId",
              CASE
                WHEN w.reason = 'approval' AND NOT EXISTS (SELECT 1 FROM avalon_pending_actions pa
                  WHERE pa.org_id = w.org_id AND pa.action_id = json_extract(g.state_json, '$.actionId')
                    AND pa.state = 'awaiting_approval' AND pa.expires_at > ${at}) THEN 'approval_not_live'
                WHEN EXISTS (SELECT 1 FROM avalon_connection_asks ca WHERE ca.org_id = w.org_id
                  AND ca.widget_id = w.widget_id AND (ca.state <> 'open' OR EXISTS (SELECT 1
                    FROM avalon_records e WHERE e.org_id = ca.org_id AND e.record_id = ca.entry_record_id
                      AND e.state = 'dropped' AND ${carriesEntry(sql, "ca")})))
                  THEN 'send_not_open'
                WHEN EXISTS (SELECT 1 FROM avalon_questions q WHERE q.org_id = w.org_id
                    AND (q.widget_id = w.widget_id OR q.raise_widget_id = w.widget_id))
                  AND NOT EXISTS (SELECT 1 FROM avalon_questions q WHERE q.org_id = w.org_id
                    AND q.state = 'open' AND (q.widget_id = w.widget_id OR q.raise_widget_id = w.widget_id))
                  THEN 'question_settled'
                WHEN EXISTS (SELECT 1 FROM avalon_recommendations r WHERE r.org_id = w.org_id
                    AND r.widget_id = w.widget_id AND r.state = 'open'
                    AND r.posted_at <= ${at - AVALON_CHOICE_CARD_TTL_MS})
                  THEN 'question_settled'
              END AS reason
            FROM avalon_waiting w
            LEFT JOIN avalon_widgets g ON g.org_id = w.org_id AND g.widget_id = w.widget_id
            WHERE w.org_id = ${fanOrg} AND w.waiting_id IN ${sql.in(ids)}
              AND w.widget_id IS NOT NULL
            ORDER BY w.waiting_id`;
          return rows
            .filter((row) => row.reason !== null)
            .map((row) => row.waitingId)
            .toSorted();
        });

        // Fresh uncached reference reads (identical to main's single-viewer path: no basis, no sensed).
        const freshOpen = (personId: AvalonPersonId, ownerLevel: boolean) =>
          Effect.gen(function* () {
            const at = yield* Clock.currentTimeMillis;
            return yield* AvalonOpen.compute({
              orgId: fanOrg,
              viewer: { personId, ownerLevel },
              at,
              acceptSenses,
            });
          });
        const freshPulse = (personId: AvalonPersonId, ownerLevel: boolean) =>
          Effect.gen(function* () {
            const at = yield* Clock.currentTimeMillis;
            const page = yield* Pulse.read(asFan(personId), {
              orgId: fanOrg,
              includeHandled: true,
              acceptSenses,
            });
            const holds = yield* liveHolds(fanOrg, at);
            const { counted } = yield* Pulse.attentionTasks(
              fanOrg,
              personId,
              ownerLevel,
              at,
              holds,
            );
            return { ...page, tasksNeedsYou: counted.length };
          });

        const subs = yield* Effect.forEach(viewers, ({ name, id }) =>
          Effect.gen(function* () {
            const openQ = yield* Queue.unbounded<AvalonOpenEvent>();
            const pulseQ = yield* Queue.unbounded<AvalonPulseEvent>();
            yield* Open.subscribe(asFan(id), { orgId: fanOrg, acceptSenses }).pipe(
              Stream.runForEach((ev) => Queue.offer(openQ, ev)),
              Effect.forkScoped,
            );
            yield* Pulse.subscribe(asFan(id), pulseInput).pipe(
              Stream.runForEach((ev) => Queue.offer(pulseQ, ev)),
              Effect.forkScoped,
            );
            const openFirst = yield* Queue.take(openQ);
            const pulseFirst = yield* Queue.take(pulseQ);
            if (openFirst._tag !== "snapshot" || pulseFirst._tag !== "snapshot")
              return yield* Effect.die(new Error(`Missing initial snapshot for ${name}`));
            return {
              name,
              id,
              openQ,
              pulseQ,
              openHeld: openFirst.read as AvalonOpenRead,
              pulseHeld: pulseFirst.read as AvalonPulseScreenRead,
            };
          }),
        );

        const drainQueue = <A>(q: Queue.Queue<A>) =>
          Effect.gen(function* () {
            if ((yield* Queue.size(q)) === 0) return [] as ReadonlyArray<A>;
            return yield* Queue.takeAll(q);
          });
        const flushLoop = Effect.callback<void>((resume) => {
          setImmediate(() => resume(Effect.void));
        });
        const settle = (d: Parameters<typeof TestClock.adjust>[0]) =>
          Effect.gen(function* () {
            for (let i = 0; i < 4; i++) yield* flushLoop;
            yield* TestClock.adjust(d);
          });

        const drainAndVerify = Effect.fn("test.drainAndVerify")(function* (
          step: string,
          ownerLevels: Readonly<Record<string, boolean>>,
          opts?: {
            readonly expectOpen?: ReadonlyArray<string>;
            readonly expectPulse?: ReadonlyArray<string>;
            readonly maxEventsPerSub?: number;
          },
        ) {
          // Let every subscriber fiber finish its coalescing sleep and setImmediate yields.
          for (let i = 0; i < 12; i++) yield* flushLoop;
          for (const sub of subs) {
            const openEvents = yield* drainQueue(sub.openQ);
            const pulseEvents = yield* drainQueue(sub.pulseQ);
            for (const ev of openEvents) {
              if (ev._tag === "snapshot") sub.openHeld = ev.read;
              else if (ev._tag === "changed") sub.openHeld = avalonOpenApply(sub.openHeld, ev);
            }
            for (const ev of pulseEvents) {
              if (ev._tag === "snapshot") sub.pulseHeld = ev.read;
              else if (ev._tag === "changed") sub.pulseHeld = avalonPulseApply(sub.pulseHeld, ev);
            }
            const isOwner = ownerLevels[sub.name]!;
            const at = yield* Clock.currentTimeMillis;
            const expectedOpen = yield* freshOpen(sub.id, isOwner);
            const expectedPulse = yield* freshPulse(sub.id, isOwner);
            assert.strictEqual(
              JSON.stringify({ ...sub.openHeld, asOf: expectedOpen.asOf }),
              JSON.stringify(expectedOpen),
              `${step}: ${sub.name} Open payload must be byte-identical to uncached read`,
            );
            assert.strictEqual(
              JSON.stringify({ ...sub.pulseHeld, asOf: expectedPulse.asOf }),
              JSON.stringify(expectedPulse),
              `${step}: ${sub.name} Pulse payload must be byte-identical to uncached read`,
            );
            // Cross-check against origin/main's pre-change visibleTo and settledWaiting SQL oracles.
            if (!isOwner) {
              const mainWorkIds = yield* mainVisibleWorkRecordIds(sub.id, at);
              const streamWorkIds = [
                ...new Set(
                  sub.pulseHeld.facts
                    .filter(
                      (fact) =>
                        fact.family === "work" &&
                        !LOOKED_AFTER_SENSES.has(fact.sense) &&
                        fact.subject.recordId !== undefined,
                    )
                    .map((fact) => fact.subject.recordId!),
                ),
              ].toSorted();
              assert.deepStrictEqual(
                streamWorkIds,
                mainWorkIds,
                `${step}: ${sub.name} visible work facts must match origin/main visibleTo`,
              );
            }
            const mainSettled = new Set(yield* mainSettledWaitingIds(sub.id, at));
            const rawWaiting = (yield* waitingFor(
              { _tag: "person", orgId: fanOrg, personId: sub.id },
              { others: true },
            )).filter(avalonChatWaiting);
            const expectedOpenWaiting = rawWaiting
              .filter((item) => !mainSettled.has(item.waitingId))
              .map((item) => `waiting:${item.waitingId}`)
              .toSorted();
            const streamWaiting = sub.openHeld.rows
              .filter((row) => row.item._tag === "waiting")
              .map((row) => row.id)
              .toSorted();
            assert.deepStrictEqual(
              streamWaiting,
              expectedOpenWaiting,
              `${step}: ${sub.name} waiting rows must match origin/main settledWaiting`,
            );
            if (opts?.expectOpen?.includes(sub.name)) {
              assert.isAbove(openEvents.length, 0, `${step}: expected open event for ${sub.name}`);
            }
            if (opts?.expectPulse?.includes(sub.name)) {
              assert.isAbove(
                pulseEvents.length,
                0,
                `${step}: expected pulse event for ${sub.name}`,
              );
            }
            if (opts?.maxEventsPerSub !== undefined) {
              assert.isAtMost(
                openEvents.length,
                opts.maxEventsPerSub,
                `${step}: ${sub.name} open burst`,
              );
              assert.isAtMost(
                pulseEvents.length,
                opts.maxEventsPerSub,
                `${step}: ${sub.name} pulse burst`,
              );
            }
            // Privacy checks: members never see private W-1, Secret Client, or Money overdue.
            if (!isOwner) {
              const serialized = JSON.stringify([sub.openHeld, sub.pulseHeld]);
              assert.notInclude(
                serialized,
                "W-1",
                `${step}: ${sub.name} must not see private task`,
              );
              assert.notInclude(
                serialized,
                "Secret Client",
                `${step}: ${sub.name} must not see private client`,
              );
              assert.notInclude(
                serialized,
                "INV-1",
                `${step}: ${sub.name} must not see Money invoice`,
              );
              assert.notInclude(
                serialized,
                "money:overdue",
                `${step}: ${sub.name} must not see Money overdue`,
              );
            }
          }
        });

        const levels: Record<string, boolean> = {
          rhea: true,
          meera: true,
          zoya: false,
          arjun: false,
        };
        yield* drainAndVerify("initial", levels);

        // 1. Burst of 4 rapid edits to shared task W-3 in one tick -> coalesces to <= 1 event per subscriber.
        let w3Rev = (yield* Work.get(asFan(rhea), {
          orgId: fanOrg,
          key: AvalonRecordKey.make("W-3"),
        })).rev;
        for (let i = 1; i <= 4; i++) {
          const updated = yield* Work.update(asFan(rhea), {
            orgId: fanOrg,
            key: AvalonRecordKey.make("W-3"),
            rev: w3Rev,
            title: `Shared launch checklist v${i}`,
            ...(i === 4 ? { dueAt: DateTime.formatIso(DateTime.makeUnsafe(NOW - 2 * DAY)) } : {}),
          });
          w3Rev = updated.rev;
        }
        yield* settle(Open.AVALON_OPEN_SETTLE);
        yield* drainAndVerify("burst-4-shared-edits", levels, {
          expectOpen: ["rhea", "meera"],
          expectPulse: ["rhea", "meera"],
          maxEventsPerSub: 1,
        });

        // 2. Edit private task W-1 -> members receive 0 events and never see W-1.
        yield* Work.update(asFan(rhea), {
          orgId: fanOrg,
          key: AvalonRecordKey.make("W-1"),
          rev: 1,
          title: "Private board deck updated",
        });
        yield* settle(Open.AVALON_OPEN_SETTLE);
        yield* drainAndVerify("private-task-edit", levels, {
          expectOpen: ["rhea", "meera"],
        });
        assert.strictEqual(yield* Queue.size(subs[2]!.openQ), 0, "zoya ignores private task edit");
        assert.strictEqual(yield* Queue.size(subs[3]!.openQ), 0, "arjun ignores private task edit");

        // 3. Move Zoya's task W-4 to late -> Zoya and owners see it, Arjun does not.
        yield* Work.update(asFan(rhea), {
          orgId: fanOrg,
          key: AvalonRecordKey.make("W-4"),
          rev: 1,
          dueAt: DateTime.formatIso(DateTime.makeUnsafe(NOW - 2 * DAY)),
        });
        yield* settle(Open.AVALON_OPEN_SETTLE);
        yield* drainAndVerify("zoya-task-late", levels, {
          expectOpen: ["rhea", "meera", "zoya"],
          expectPulse: ["zoya"],
        });

        // 4. Same-role scope narrowing inside the 2 s shared window: Zoya leaves dept-design -> drops W-5.
        assert.include(
          JSON.stringify(subs[2]!.pulseHeld),
          "W-5",
          "Zoya sees W-5 before leaving scope",
        );
        assert.include(
          JSON.stringify(subs[2]!.pulseHeld),
          "C-2",
          "Zoya sees C-2 while Clients is on",
        );
        yield* TestClock.adjust("500 millis");
        yield* sql`DELETE FROM avalon_scope_members WHERE org_id = ${fanOrg} AND scope_id = 'dept-design' AND person_id = ${zoya}`;
        yield* (yield* AvalonRecords.AvalonRecords).peopleMoved(fanOrg, [zoya]);
        yield* drainAndVerify("zoya-scope-narrowed", levels, {
          expectOpen: ["zoya"],
          expectPulse: ["zoya"],
        });
        assert.notInclude(JSON.stringify(subs[2]!.pulseHeld), "W-5", "Zoya Pulse drops W-5");
        assert.notInclude(JSON.stringify(subs[2]!.openHeld), "W-5", "Zoya Open drops W-5");
        assert.include(
          JSON.stringify(subs[2]!.pulseHeld),
          "C-2",
          "Zoya still sees C-2 before Clients off",
        );

        // 5. Clients-off switch inside the 2 s shared window: Zoya loses Clients -> drops C-2.
        yield* TestClock.adjust("500 millis");
        yield* sql`UPDATE avalon_people SET sees_clients = 0 WHERE org_id = ${fanOrg} AND person_id = ${zoya}`;
        yield* sql`DELETE FROM avalon_scope_members WHERE org_id = ${fanOrg} AND scope_id = 'place-clients' AND person_id = ${zoya}`;
        yield* (yield* AvalonRecords.AvalonRecords).peopleMoved(fanOrg, [zoya]);
        yield* drainAndVerify("zoya-clients-off", levels, {
          expectOpen: ["zoya"],
          expectPulse: ["zoya"],
        });
        assert.notInclude(JSON.stringify(subs[2]!.pulseHeld), "C-2", "Zoya Pulse drops C-2");
        assert.notInclude(JSON.stringify(subs[2]!.openHeld), "C-2", "Zoya Open drops C-2");

        // 6. Demote Meera mid-stream (still inside the 2 s window) -> immediately drops private W-1, Secret Client, and Money overdue.
        yield* settle(Open.AVALON_OPEN_SETTLE);
        yield* sql`UPDATE avalon_people SET access = 'member', sees_money = 0, sees_clients = 0
          WHERE org_id = ${fanOrg} AND person_id = ${meera}`;
        yield* (yield* AvalonRecords.AvalonRecords).peopleMoved(fanOrg, [meera]);
        levels.meera = false;
        yield* drainAndVerify("meera-demoted", levels, {
          expectOpen: ["meera"],
          expectPulse: ["meera"],
        });

        // 7. Pulse tick reuses tick.facts for owner-level viewers and stays byte-identical.
        yield* AvalonPulse.tick(fanOrg, yield* Clock.currentTimeMillis);
        yield* settle(RefreshHub.AVALON_REFRESH_SETTLE);
        yield* drainAndVerify("after-pulse-tick", levels);
      }),
    ).pipe(Effect.provide(fanLayer));
  },
);

it.effect(
  "a member losing a scope inside the shared window stops seeing its task on Pulse and Open",
  () => {
    const scopeOrg = AvalonOrgId.make("ambermill-scope");
    const asScope = (personId: AvalonPersonId): ReadonlyArray<PersonIdentity> => [
      { _tag: "person", orgId: scopeOrg, personId },
    ];
    const scopeLayer = Layer.mergeAll(AvalonChatHub.layer, AvalonRecords.layer).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          AvalonChatRepository.layer,
          RefreshHub.layer,
          Layer.succeed(AvalonIdentity, {
            owner: { _tag: "person" as const, orgId: scopeOrg, personId: rhea },
            isAgentThread: () => false,
            isLeadThread: () => false,
            resolve: () => Effect.succeed([]),
            resolveSession: () => Effect.succeed([]),
            isOwner: () => false,
          } as unknown as AvalonIdentity["Service"]),
          gate,
        ),
      ),
      Layer.provideMerge(AvalonEventQueue.layer),
      Layer.provideMerge(AvalonPersistence.layer),
      Layer.provideMerge(makeMigratedSqliteLayer()),
    );
    return Effect.scoped(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* TestClock.setTime(NOW);
        const zoya = AvalonPersonId.make("zoya");
        yield* sql`INSERT INTO avalon_orgs VALUES (${scopeOrg}, 'Ambermill Scope', ${stamp})`;
        yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
          dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
        VALUES (${scopeOrg}, 'UTC', '08:30', '18:00', '02:00', 0, 1, '09:00', '[]')`;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
          access, sees_clients, sees_money)
        VALUES (${rhea}, ${scopeOrg}, 'rhea', 'Rhea', ${stamp}, 'owner', 1, 1),
               (${zoya}, ${scopeOrg}, 'zoya', 'Zoya', ${stamp}, 'member', 1, 0)`;
        yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
        VALUES (${scopeOrg}, 'work', 'work', 'W', 1, 0)`;
        yield* sql`INSERT INTO avalon_scopes (org_id, scope_id, kind, label, ref_id, created_at)
        VALUES (${scopeOrg}, 'dept-design', 'dept', 'Design', 'design', 0)`;
        yield* sql`INSERT INTO avalon_scope_members (org_id, scope_id, person_id, role, granted_at, granted_by)
        VALUES (${scopeOrg}, 'dept-design', ${zoya}, 'member', 0, ${rhea})`;
        // Rhea's late Design task: Zoya sees it only through the Design scope.
        yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, state, owner_kind,
          owner_id, due_at, sensitive, created_by_kind, created_by_id, origin_key, created_at,
          updated_at, scope_id)
        VALUES (${scopeOrg}, 'r-W-9', 'work', 'W-9', 'Invented Design review', 'doing', 'person',
          ${rhea}, ${NOW - 2 * DAY}, 0, 'person', ${rhea}, 'origin-W-9', ${NOW - HOUR},
          ${NOW - HOUR}, 'dept-design')`;

        const pulseQ = yield* Queue.unbounded<AvalonPulseEvent>();
        const openQ = yield* Queue.unbounded<AvalonOpenEvent>();
        yield* Pulse.subscribe(asScope(zoya), { orgId: scopeOrg, includeHandled: true }).pipe(
          Stream.runForEach((ev) => Queue.offer(pulseQ, ev)),
          Effect.forkScoped,
        );
        yield* Open.subscribe(asScope(zoya), { orgId: scopeOrg }).pipe(
          Stream.runForEach((ev) => Queue.offer(openQ, ev)),
          Effect.forkScoped,
        );
        const firstPulse = yield* Queue.take(pulseQ);
        const firstOpen = yield* Queue.take(openQ);
        if (firstPulse._tag !== "snapshot" || firstOpen._tag !== "snapshot")
          return yield* Effect.die(new Error("No snapshot."));
        let pulseHeld = firstPulse.read as AvalonPulseScreenRead;
        let openHeld = firstOpen.read as AvalonOpenRead;
        const flush = Effect.callback<void>((resume) => {
          setImmediate(() => resume(Effect.void));
        });
        const drain = Effect.gen(function* () {
          for (let i = 0; i < 12; i++) yield* flush;
          for (const ev of (yield* Queue.size(pulseQ)) === 0 ? [] : yield* Queue.takeAll(pulseQ))
            if (ev._tag === "snapshot") pulseHeld = ev.read;
            else if (ev._tag === "changed") pulseHeld = avalonPulseApply(pulseHeld, ev);
          for (const ev of (yield* Queue.size(openQ)) === 0 ? [] : yield* Queue.takeAll(openQ))
            if (ev._tag === "snapshot") openHeld = ev.read;
            else if (ev._tag === "changed") openHeld = avalonOpenApply(openHeld, ev);
        });
        assert.include(JSON.stringify(pulseHeld), "W-9", "Zoya sees the Design task at first");

        // Work moves for everyone (an undo, another process): Zoya's page is read into the shared basis.
        yield* (yield* AvalonRecords.AvalonRecords).announce(scopeOrg);
        for (let i = 0; i < 60; i++) yield* flush;
        yield* TestClock.adjust(Pulse.AVALON_PULSE_SETTLE);
        for (let i = 0; i < 60; i++) yield* flush;
        yield* drain;
        assert.include(JSON.stringify(pulseHeld), "W-9");

        // One second later, still in the window: Zoya leaves Design (as AvalonPeople does it).
        yield* TestClock.adjust("1 second");
        yield* sql`DELETE FROM avalon_scope_members WHERE org_id = ${scopeOrg} AND person_id = ${zoya}`;
        yield* (yield* AvalonRecords.AvalonRecords).peopleMoved(scopeOrg, [zoya]);
        yield* drain;

        const fresh = yield* Pulse.read(asScope(zoya), { orgId: scopeOrg, includeHandled: true });
        assert.notInclude(JSON.stringify(fresh), "W-9", "a fresh read drops the task");
        assert.deepStrictEqual(
          {
            pulse: JSON.stringify(pulseHeld).includes("W-9"),
            open: JSON.stringify(openHeld).includes("W-9"),
          },
          { pulse: false, open: false },
          "Zoya's Pulse and Open streams drop the task",
        );
      }),
    ).pipe(Effect.provide(scopeLayer));
  },
);

it.effect(
  "targeted task-discussion announce updates and clears a member's Needs you within the shared window",
  () => {
    const discussOrg = AvalonOrgId.make("ambermill-discuss");
    const asDiscuss = (personId: AvalonPersonId): ReadonlyArray<PersonIdentity> => [
      { _tag: "person", orgId: discussOrg, personId },
    ];
    const discussLayer = Layer.mergeAll(AvalonChatHub.layer, AvalonRecords.layer).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          AvalonChatRepository.layer,
          RefreshHub.layer,
          Layer.succeed(AvalonIdentity, {
            owner: { _tag: "person" as const, orgId: discussOrg, personId: rhea },
            isAgentThread: () => false,
            isLeadThread: () => false,
            resolve: () => Effect.succeed([]),
            resolveSession: () => Effect.succeed([]),
            isOwner: () => false,
          } as unknown as AvalonIdentity["Service"]),
          gate,
        ),
      ),
      Layer.provideMerge(AvalonEventQueue.layer),
      Layer.provideMerge(AvalonPersistence.layer),
      Layer.provideMerge(makeMigratedSqliteLayer()),
    );
    return Effect.scoped(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* TestClock.setTime(NOW);
        const zoya = AvalonPersonId.make("zoya");
        yield* sql`INSERT INTO avalon_orgs VALUES (${discussOrg}, 'Ambermill Discuss', ${stamp})`;
        yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
            dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
          VALUES (${discussOrg}, 'UTC', '08:30', '18:00', '02:00', 0, 1, '09:00', '[]')`;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
            access, sees_clients, sees_money)
          VALUES (${rhea}, ${discussOrg}, 'rhea', 'Rhea', ${stamp}, 'owner', 1, 1),
                 (${zoya}, ${discussOrg}, 'zoya', 'Zoya', ${stamp}, 'member', 1, 0)`;
        for (const p of [rhea, zoya])
          yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
            VALUES (${`session-d-${p}`}, ${discussOrg}, ${p}, 0)`;
        yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
          VALUES (${discussOrg}, 'work', 'work', 'W', 1, 0)`;
        // Future task owned by Zoya (due in 30 days -> under "comingUp", so enters Zoya's Needs you only when unread).
        yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, state, owner_kind,
            owner_id, due_at, sensitive, created_by_kind, created_by_id, origin_key, created_at,
            updated_at)
          VALUES (${discussOrg}, 'r-W-10', 'work', 'W-10', 'Shared spec review', 'doing', 'person',
            ${zoya}, ${NOW + 30 * DAY}, 0, 'person', ${rhea}, 'origin-W-10', ${NOW - HOUR},
            ${NOW - HOUR})`;
        yield* Work.share(asDiscuss(rhea), {
          orgId: discussOrg,
          keys: [AvalonRecordKey.make("W-10")],
          shared: true,
        });
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, task_record_id, created_at)
          VALUES ('chat-w10', ${discussOrg}, 'team_group', 0, 'r-W-10', ${stamp})`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
            role, joined_at, joined_seq)
          VALUES ('m-rhea', ${discussOrg}, 'chat-w10', 'person', ${rhea}, 'owner', ${stamp}, 0),
                 ('m-zoya', ${discussOrg}, 'chat-w10', 'person', ${zoya}, 'member', ${stamp}, 0)`;

        const pulseQ = yield* Queue.unbounded<AvalonPulseEvent>();
        const openQ = yield* Queue.unbounded<AvalonOpenEvent>();
        yield* Pulse.subscribe(asDiscuss(zoya), {
          orgId: discussOrg,
          includeHandled: true,
          tasksNeedsYou: true,
        }).pipe(
          Stream.runForEach((ev) => Queue.offer(pulseQ, ev)),
          Effect.forkScoped,
        );
        yield* Open.subscribe(asDiscuss(zoya), { orgId: discussOrg }).pipe(
          Stream.runForEach((ev) => Queue.offer(openQ, ev)),
          Effect.forkScoped,
        );
        const firstPulse = yield* Queue.take(pulseQ);
        const firstOpen = yield* Queue.take(openQ);
        if (firstPulse._tag !== "snapshot" || firstOpen._tag !== "snapshot")
          return yield* Effect.die(new Error("No snapshot."));
        let pulseHeld = firstPulse.read as AvalonPulseScreenRead;
        let openHeld = firstOpen.read as AvalonOpenRead;
        const flush = Effect.callback<void>((resume) => {
          setImmediate(() => resume(Effect.void));
        });
        const drain = Effect.gen(function* () {
          for (let i = 0; i < 16; i++) yield* flush;
          for (const ev of (yield* Queue.size(pulseQ)) === 0 ? [] : yield* Queue.takeAll(pulseQ))
            if (ev._tag === "snapshot") pulseHeld = ev.read;
            else if (ev._tag === "changed") pulseHeld = avalonPulseApply(pulseHeld, ev);
          for (const ev of (yield* Queue.size(openQ)) === 0 ? [] : yield* Queue.takeAll(openQ))
            if (ev._tag === "snapshot") openHeld = ev.read;
            else if (ev._tag === "changed") openHeld = avalonOpenApply(openHeld, ev);
        });
        const settle = Effect.gen(function* () {
          for (let i = 0; i < 16; i++) yield* flush;
          yield* TestClock.adjust(Open.AVALON_OPEN_SETTLE);
          yield* drain;
        });

        assert.strictEqual(pulseHeld.tasksNeedsYou, 0, "no unread discussion initially");
        assert.isFalse(openHeld.rows.some((row) => row.id === "task:W-10"));

        // 1. Edit the shared task: warms the 2 s shared basis for Zoya.
        const current = yield* Work.get(asDiscuss(rhea), {
          orgId: discussOrg,
          key: AvalonRecordKey.make("W-10"),
        });
        yield* Work.update(asDiscuss(rhea), {
          orgId: discussOrg,
          key: AvalonRecordKey.make("W-10"),
          rev: current.rev,
          title: "Shared spec review v2",
        });
        yield* settle;
        assert.strictEqual(pulseHeld.tasksNeedsYou, 0);

        // 2. Within the 2 s window, Rhea posts a comment and targeted announce notifies only Zoya
        // (workSeq does NOT advance; only tick.team.get(zoya) bumps).
        yield* TestClock.adjust("500 millis");
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_member_id,
            author_kind, author_person_id, author_role, kind, body, mentions_json, status, silent,
            created_at)
          VALUES ('msg-1', ${discussOrg}, 'chat-w10', 1, 'm-rhea', 'human', ${rhea}, 'owner',
            'text', 'Please check section 2', '[]', 'posted', 0, ${stamp})`;
        yield* (yield* AvalonRecords.AvalonRecords).announce(discussOrg, ["r-W-10"], [zoya]);
        yield* settle;
        assert.strictEqual(
          pulseHeld.tasksNeedsYou,
          1,
          "unread discussion increments Pulse tasksNeedsYou",
        );
        assert.isTrue(
          openHeld.rows.some((row) => row.id === "task:W-10"),
          "unread discussion appears in Zoya's Open stream",
        );

        // 3. Still within the 2 s window, Zoya marks it read (another targeted announce with workSeq unchanged).
        yield* TestClock.adjust("500 millis");
        yield* sql`INSERT INTO avalon_read_state (org_id, chat_id, member_id, last_read_seq, updated_at)
          VALUES (${discussOrg}, 'chat-w10', 'm-zoya', 1, ${stamp})`;
        yield* (yield* AvalonRecords.AvalonRecords).announce(discussOrg, ["r-W-10"], [zoya]);
        yield* settle;
        assert.strictEqual(pulseHeld.tasksNeedsYou, 0, "marking read clears Pulse tasksNeedsYou");
        assert.isFalse(
          openHeld.rows.some((row) => row.id === "task:W-10"),
          "marking read clears W-10 from Zoya's Open stream",
        );
      }),
    ).pipe(Effect.provide(discussLayer));
  },
);

it.effect("coalesces four rapid Work edits into one Open update with the final title", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seed;
      const events = yield* follow(as(rhea));
      let held = yield* snapshotOf(events);
      const flush = Effect.callback<void>((resume) => {
        setImmediate(() => resume(Effect.void));
      });

      // Four rapid Work edits within one tick coalesce into a single Open change event.
      for (let i = 1; i <= 4; i++) {
        yield* sql`UPDATE avalon_records SET title = ${`Invented W-1 v${i}`}, rev = ${i + 1},
          updated_at = ${NOW + i} WHERE org_id = ${orgId} AND key = 'W-1'`;
        yield* (yield* AvalonRecords.AvalonRecords).announce(orgId, ["r-W-1"]);
      }
      for (let i = 0; i < 8; i++) yield* flush;
      assert.strictEqual(yield* Queue.size(events), 0, "waits for 50 ms burst window");
      yield* TestClock.adjust(Open.AVALON_OPEN_SETTLE);
      for (let i = 0; i < 8; i++) yield* flush;
      assert.strictEqual(yield* Queue.size(events), 1, "coalesces 4 rapid edits into 1 event");
      held = avalonOpenApply(held, yield* changeOf(events));
      assert.isTrue(mentions(held, "Invented W-1 v4"));
    }),
  ).pipe(Effect.provide(layer)),
);

it.effect(
  "shares one basis and one sense across mixed subscribers on one edit, and separates same-seq ticks",
  () => {
    const shareOrg = AvalonOrgId.make("ambermill-share");
    const asShare = (personId: AvalonPersonId): ReadonlyArray<PersonIdentity> => [
      { _tag: "person", orgId: shareOrg, personId },
    ];
    const shareLayer = Layer.mergeAll(AvalonChatHub.layer, AvalonRecords.layer).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          AvalonChatRepository.layer,
          RefreshHub.layer,
          Layer.succeed(AvalonIdentity, {
            owner: { _tag: "person" as const, orgId: shareOrg, personId: rhea },
            isAgentThread: () => false,
            isLeadThread: () => false,
            resolve: () => Effect.succeed([]),
            resolveSession: () => Effect.succeed([]),
            isOwner: () => false,
          } as unknown as AvalonIdentity["Service"]),
          gate,
        ),
      ),
      Layer.provideMerge(AvalonEventQueue.layer),
      Layer.provideMerge(AvalonPersistence.layer),
      Layer.provideMerge(makeMigratedSqliteLayer()),
    );
    return Effect.scoped(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* TestClock.setTime(NOW);
        const zoya = AvalonPersonId.make("zoya");
        yield* sql`INSERT INTO avalon_orgs VALUES (${shareOrg}, 'Ambermill Share', ${stamp})`;
        yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
            dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
          VALUES (${shareOrg}, 'UTC', '08:30', '18:00', '02:00', 0, 1, '09:00', '[]')`;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
            access, sees_clients, sees_money)
          VALUES (${rhea}, ${shareOrg}, 'rhea', 'Rhea', ${stamp}, 'owner', 1, 1),
                 (${meera}, ${shareOrg}, 'meera', 'Meera', ${stamp}, 'co_owner', 1, 1),
                 (${zoya}, ${shareOrg}, 'zoya', 'Zoya', ${stamp}, 'member', 1, 0)`;
        for (const p of [rhea, meera, zoya])
          yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
            VALUES (${`session-s-${p}`}, ${shareOrg}, ${p}, 0)`;
        yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
          VALUES (${shareOrg}, 'work', 'work', 'W', 1, 0)`;
        yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, state, owner_kind,
            owner_id, due_at, sensitive, created_by_kind, created_by_id, origin_key, created_at,
            updated_at)
          VALUES (${shareOrg}, 'r-W-1', 'work', 'W-1', 'Shared late task', 'doing', 'person',
            ${zoya}, ${NOW - 2 * DAY}, 0, 'person', ${rhea}, 'origin-W-1', ${NOW - HOUR},
            ${NOW - HOUR})`;
        yield* Work.share(asShare(rhea), {
          orgId: shareOrg,
          keys: [AvalonRecordKey.make("W-1")],
          shared: true,
        });

        const basisSpy = vi.spyOn(AvalonPulse, "promisesOnDeals");
        const senseSpy = vi.spyOn(AvalonPulse, "sense");
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            basisSpy.mockRestore();
            senseSpy.mockRestore();
          }),
        );

        const subs = yield* Effect.forEach([rhea, meera, zoya], (id) =>
          Effect.gen(function* () {
            const openQ = yield* Queue.unbounded<AvalonOpenEvent>();
            const pulseQ = yield* Queue.unbounded<AvalonPulseEvent>();
            yield* Open.subscribe(asShare(id), { orgId: shareOrg }).pipe(
              Stream.runForEach((ev) => Queue.offer(openQ, ev)),
              Effect.forkScoped,
            );
            yield* Pulse.subscribe(asShare(id), {
              orgId: shareOrg,
              includeHandled: true,
              tasksNeedsYou: true,
            }).pipe(
              Stream.runForEach((ev) => Queue.offer(pulseQ, ev)),
              Effect.forkScoped,
            );
            const openFirst = yield* Queue.take(openQ);
            const pulseFirst = yield* Queue.take(pulseQ);
            if (openFirst._tag !== "snapshot" || pulseFirst._tag !== "snapshot")
              return yield* Effect.die(new Error("Missing snapshot."));
            return {
              id,
              openQ,
              pulseQ,
              openHeld: openFirst.read as AvalonOpenRead,
              pulseHeld: pulseFirst.read as AvalonPulseScreenRead,
            };
          }),
        );

        const flush = Effect.callback<void>((resume) => {
          setImmediate(() => resume(Effect.void));
        });
        const drain = Effect.gen(function* () {
          for (let i = 0; i < 16; i++) yield* flush;
          for (const sub of subs) {
            for (const ev of (yield* Queue.size(sub.openQ)) === 0
              ? []
              : yield* Queue.takeAll(sub.openQ))
              if (ev._tag === "snapshot") sub.openHeld = ev.read;
              else if (ev._tag === "changed") sub.openHeld = avalonOpenApply(sub.openHeld, ev);
            for (const ev of (yield* Queue.size(sub.pulseQ)) === 0
              ? []
              : yield* Queue.takeAll(sub.pulseQ))
              if (ev._tag === "snapshot") sub.pulseHeld = ev.read;
              else if (ev._tag === "changed") sub.pulseHeld = avalonPulseApply(sub.pulseHeld, ev);
          }
        });
        const settle = Effect.gen(function* () {
          for (let i = 0; i < 16; i++) yield* flush;
          yield* TestClock.adjust(Open.AVALON_OPEN_SETTLE);
          yield* drain;
        });

        // 1. One Work edit through AvalonRecords -> 3 subscribers (6 streams) share ONE basis and ONE sense.
        basisSpy.mockClear();
        senseSpy.mockClear();
        const cur = yield* Work.get(asShare(rhea), {
          orgId: shareOrg,
          key: AvalonRecordKey.make("W-1"),
        });
        yield* Work.update(asShare(rhea), {
          orgId: shareOrg,
          key: AvalonRecordKey.make("W-1"),
          rev: cur.rev,
          title: "Shared late task v2",
        });
        yield* settle;
        for (const sub of subs) {
          assert.include(JSON.stringify(sub.openHeld), "Shared late task v2");
        }
        assert.deepStrictEqual(
          { basisBuilds: basisSpy.mock.calls.length, senseRuns: senseSpy.mock.calls.length },
          { basisBuilds: 1, senseRuns: 1 },
          "one Work edit across 3 mixed subscribers (6 streams) builds basis once and senses once",
        );

        // 2. Two different published ticks with the same workSeq (teammate-only announce) must NOT share a basis.
        basisSpy.mockClear();
        senseSpy.mockClear();
        yield* sql`UPDATE avalon_records SET title = 'Teammate tick 1' WHERE org_id = ${shareOrg} AND record_id = 'r-W-1'`;
        yield* (yield* AvalonRecords.AvalonRecords).announce(shareOrg, ["r-W-1"], [zoya]);
        yield* settle;
        assert.include(JSON.stringify(subs[2]!.openHeld), "Teammate tick 1");

        yield* sql`UPDATE avalon_records SET title = 'Teammate tick 2' WHERE org_id = ${shareOrg} AND record_id = 'r-W-1'`;
        yield* (yield* AvalonRecords.AvalonRecords).announce(shareOrg, ["r-W-1"], [zoya]);
        yield* settle;
        assert.include(JSON.stringify(subs[2]!.openHeld), "Teammate tick 2");
        assert.deepStrictEqual(
          { basisBuilds: basisSpy.mock.calls.length, senseRuns: senseSpy.mock.calls.length },
          { basisBuilds: 2, senseRuns: 2 },
          "two distinct published ticks with the same workSeq must build two separate bases",
        );
      }),
    ).pipe(Effect.provide(shareLayer));
  },
);
