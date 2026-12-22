// Loaded first: the chat and trigger modules import each other.
import "../chat/KinChatService.ts";
import { assert, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import {
  KIN_PULSE_LATER_SENSES,
  KinChatError,
  KinChatId,
  KinOrgId,
  KinPersonId,
  KinWaitingId,
  KinWidgetId,
  type KinOpenEvent,
  type KinOpenRead,
  kinOpenApply,
  type KinPulseEvent,
  kinPulseApply,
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

import * as SpaceRecords from "../spaceEngine/service/SpaceRecords.ts";
import { addTask, writeAs } from "../spaceEngine/tasks.testkit.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as KinChatHub from "../chat/KinChatHub.ts";
import * as KinChatRepository from "../chat/KinChatRepository.ts";
import { KinIdentity, type PersonIdentity } from "../chat/KinIdentity.ts";
import * as RefreshHub from "../chat/KinRefreshHub.ts";
import * as KinEventQueue from "../lead/KinEventQueue.ts";
import { KinLevelGate } from "../lead/LevelGate.ts";
import * as KinPersistence from "../persistence/KinPersistence.ts";
import * as KinPulse from "../pulse/KinPulse.ts";
import * as Pulse from "../pulse/people.ts";
import { addJob, editJob, publishJobs } from "../spaceEngine/waits/jobs.testkit.ts";
import * as Open from "./people.ts";

// Invented company, people and tasks only: Ambermill.
const orgId = KinOrgId.make("ambermill");
const rhea = KinPersonId.make("rhea");
const meera = KinPersonId.make("meera");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 10, 19, 12);
const stamp = "2026-10-01T00:00:00.000Z";
const as = (personId: KinPersonId, org = orgId): ReadonlyArray<PersonIdentity> => [
  { _tag: "person", orgId: org, personId },
];

const identity = Layer.mock(KinIdentity)({
  owner: { _tag: "person" as const, orgId, personId: rhea },
  isAgentThread: () => false,
  isLeadThread: () => false,
});
const gate = Layer.mock(KinLevelGate)({
  ask: () => Effect.fail(new KinChatError({ reason: "unavailable", message: "No chat here." })),
});
const layer = Layer.mergeAll(KinChatHub.layer, SpaceRecords.layer).pipe(
  Layer.provideMerge(Layer.mergeAll(KinChatRepository.layer, RefreshHub.layer, identity, gate)),
  Layer.provideMerge(KinEventQueue.layer),
  Layer.provideMerge(KinPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
);

const task = (title: string, holder: KinPersonId, dueAt: number, also?: Record<string, string>) =>
  addTask(orgId, rhea, { title, ownerId: holder, dueAt, ...(also === undefined ? {} : { also }) });

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* TestClock.setTime(NOW);
  yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Ambermill', ${stamp})`;
  yield* sql`INSERT INTO kin_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'UTC', '08:30', '18:00', '02:00', 0, 1, '09:00', '[]')`;
  for (const [person, access] of [
    [rhea, "owner"],
    [meera, "member"],
  ] as const)
    yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES (${person}, ${orgId}, ${person}, ${person}, ${stamp}, ${access})`;
  yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, last_seq, created_at)
    VALUES ('chat-meera', ${orgId}, 'team_group', 0, ${stamp})`;
  yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
      role, joined_at)
    VALUES ('member-meera', ${orgId}, 'chat-meera', 'person', ${meera}, 'member', ${stamp})`;
  // Rhea's private late task: never anywhere in Meera's stream.
  yield* task("Salary talk", rhea, NOW - 2 * DAY, { private: "yes" });
  yield* task("Call the venue", meera, NOW + HOUR);
});

const list = { orgId, acceptSenses: ["entry_late", "entry_check"] };
const follow = Effect.fn("test.follow")(function* (people: ReadonlyArray<PersonIdentity>) {
  const events = yield* Queue.unbounded<KinOpenEvent>();
  const fiber = yield* Open.subscribe(people, list).pipe(
    Stream.runForEach((event) => Queue.offer(events, event)),
    Effect.forkScoped,
  );
  return Object.assign(events, { fiber });
});
const snapshotOf = Effect.fn("test.snapshot")(function* (events: Queue.Queue<KinOpenEvent>) {
  const first = yield* Queue.take(events);
  if (first._tag !== "snapshot") return yield* Effect.die(new Error("No first list."));
  return first.read;
});
const changeOf = Effect.fn("test.change")(function* (events: Queue.Queue<KinOpenEvent>) {
  const change = yield* Queue.take(events);
  if (change._tag !== "changed") return yield* Effect.die(new Error("No change."));
  return change;
});
const mentions = (read: KinOpenRead, key: string) => JSON.stringify(read.rows).includes(key);

it.effect("a card that starts waiting on her reaches her stream as only what moved", () =>
  Effect.scoped(
    Effect.gen(function* () {
      yield* seed;
      const events = yield* follow(as(meera));
      const first = yield* Queue.take(events);
      if (first._tag !== "snapshot") return yield* Effect.die(new Error("No first list."));
      assert.deepStrictEqual(
        first.read.rows.map((row) => row.id),
        ["space:tasks:2:due"],
      );
      assert.isFalse(mentions(first.read, "Salary talk"));

      const sql = yield* SqlClient.SqlClient;
      const item = {
        waitingId: KinWaitingId.make("wait-1"),
        orgId,
        personId: meera,
        chatId: KinChatId.make("chat-meera"),
        messageId: null,
        widgetId: null,
        reason: "mention" as const,
        createdAt: DateTime.formatIso(DateTime.makeUnsafe(NOW - HOUR)),
        resolvedAt: null,
        resolution: null,
      };
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`INSERT INTO kin_waiting (waiting_id, org_id, person_id, chat_id, reason,
              created_at)
            VALUES (${item.waitingId}, ${orgId}, ${meera}, ${item.chatId}, 'mention',
              ${item.createdAt})`;
          yield* (yield* KinChatHub.KinChatHub).publish({ type: "waiting.updated", orgId, item });
        }),
      );
      const change = yield* Queue.take(events);
      if (change._tag !== "changed") return yield* Effect.die(new Error("No change."));
      assert.deepStrictEqual(
        change.updated.map((row) => row.id),
        ["waiting:wait-1"],
      );
      const fresh = yield* Open.read(as(meera), list);
      assert.deepStrictEqual<unknown>(
        { ...kinOpenApply(first.read, change), asOf: fresh.asOf },
        fresh,
      );
      assert.deepInclude(fresh.counts, { needsYou: 2, waiting: 1, spaceWaits: 1 });
      assert.isFalse(mentions(fresh, "Salary talk"));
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
        const zoya = KinPersonId.make("zoya");
        yield* sql`UPDATE kin_people SET access = 'co_owner' WHERE person_id = ${meera}`;
        yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES (${zoya}, ${orgId}, ${zoya}, ${zoya}, ${stamp}, 'member')`;
        yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, last_seq, created_at)
        VALUES ('chat-finance', ${orgId}, 'team_group', 0, ${stamp})`;
        yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind,
          person_id, role, joined_at)
        VALUES ('member-rhea', ${orgId}, 'chat-finance', 'person', ${rhea}, 'owner', ${stamp})`;
        const ask = (n: string, recipient: "owner_level" | "person") =>
          Effect.gen(function* () {
            yield* sql`INSERT INTO kin_asks (org_id, ask_id, serial, agent_id, asker_chat_id,
              person_id, recipient, chat_id, widget_id, request_key, about_json, question, due_at,
              expires_at, asked_at, agent_name, person_name, chat_name, buttons_json, protected)
            VALUES (${orgId}, ${`ask-${n}`}, ${n === "a" ? 1 : 2}, 'finance', 'chat-finance',
              ${rhea}, ${recipient}, 'chat-finance', ${`choice:${n}`}, ${n}, '[]',
              'Record the Nimbus Hosting bill?', ${NOW + DAY}, ${NOW + 7 * DAY}, ${NOW},
              'Finance', 'Rhea', 'Finance', '[]', 1)`;
            return {
              waitingId: KinWaitingId.make(`wait-${n}`),
              orgId,
              personId: rhea,
              chatId: KinChatId.make("chat-finance"),
              messageId: null,
              widgetId: KinWidgetId.make(`choice:${n}`),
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
            yield* sql`INSERT INTO kin_waiting (waiting_id, org_id, person_id, chat_id, reason,
              created_at)
            VALUES (${owners.waitingId}, ${orgId}, ${rhea}, ${owners.chatId}, 'question',
              ${owners.createdAt})`;
            yield* (yield* KinChatHub.KinChatHub).publish({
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
        const fresh = yield* Open.read(as(meera), list);
        assert.deepStrictEqual<unknown>(
          { ...kinOpenApply(first, change), asOf: fresh.asOf },
          fresh,
        );
      }),
    ).pipe(Effect.provide(layer)),
);

it.effect("a session for another company's person ends not_found", () =>
  Effect.scoped(
    Effect.gen(function* () {
      yield* seed;
      const error = yield* Open.subscribe(as(meera, KinOrgId.make("elsewhere")), {
        orgId: KinOrgId.make("elsewhere"),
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
      yield* sql`UPDATE kin_people SET removed_at = ${NOW} WHERE org_id = ${orgId}
        AND person_id = ${meera}`;
      yield* (yield* RefreshHub.KinRefreshObserver).touch(orgId, "people");
      yield* TestClock.adjust(RefreshHub.KIN_REFRESH_SETTLE);
      const error = yield* Fiber.join(events.fiber).pipe(Effect.flip);
      assert.strictEqual(error._tag === "KinChatError" && error.reason, "not_found");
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
      yield* sql`INSERT INTO kin_pending_actions (action_id, org_id, idempotency_key, kind,
          target_json, resolved_json, target_digest, nonce, revision, reason,
          requested_by_agent_id, requested_by_thread_id, provenance_json, required_approvers_json,
          state, created_at, updated_at, expires_at)
        VALUES ('act-1', ${orgId}, 'act-1', 'invented', '{}', '{}', 'd', 'n', 0, 'r', 'chief', 't',
          '{}', '[]', 'awaiting_approval', ${NOW - DAY}, ${NOW - DAY}, ${NOW + HOUR / 2})`;
      yield* sql`INSERT INTO kin_widgets (widget_id, org_id, chat_id, message_id, widget_class,
          type, revision, state_json, awaiting_json, updated_at)
        VALUES ('g-1', ${orgId}, 'chat-meera', 'm-1', 'native', 'choice', 1,
          ${JSON.stringify({ actionId: "act-1" })}, '[]', ${stamp})`;
      yield* sql`INSERT INTO kin_waiting (waiting_id, org_id, person_id, chat_id, widget_id,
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

it.effect("an owner's list the pulse moves shows its tick's facts, never an older tick's", () =>
  Effect.scoped(
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* KinPulse.tick(orgId, NOW - HOUR);
      // Late since that tick: the list opened after it shows its fact.
      yield* task("Print the banner", meera, NOW - 2 * DAY);
      const events = yield* follow(as(rhea));
      let held = yield* snapshotOf(events);
      assert.isTrue(mentions(held, "Print the banner"));
      const next = Effect.gen(function* () {
        held = kinOpenApply(held, yield* changeOf(events));
        const fresh = yield* Open.read(as(rhea), list);
        assert.deepStrictEqual<unknown>({ ...held, asOf: fresh.asOf }, fresh);
      });

      // The pulse moves with no tick since: the older tick's facts would bring it back.
      yield* sql`UPDATE kin_pulse_facts SET handled_by_kind = 'person', handled_by_id = ${rhea},
        handled_at = ${NOW} WHERE org_id = ${orgId}`;
      yield* (yield* RefreshHub.KinRefreshObserver).touch(orgId, "pulse");
      yield* TestClock.adjust(RefreshHub.KIN_REFRESH_SETTLE);
      yield* next;

      yield* task("Book the caterer", meera, NOW - 2 * DAY);
      yield* KinPulse.tick(orgId, yield* Clock.currentTimeMillis);
      yield* TestClock.adjust(RefreshHub.KIN_REFRESH_SETTLE);
      yield* next;
      assert.isTrue(mentions(held, "Book the caterer"));
    }),
  ).pipe(Effect.provide(layer)),
);

/** Lets the streams run as far as they can without the clock. */
const flush = Effect.gen(function* () {
  for (let i = 0; i < 40; i++)
    yield* Effect.callback<void>((resume) => {
      setImmediate(() => resume(Effect.void));
    });
});
const settle = flush.pipe(
  Effect.andThen(TestClock.adjust(Open.KIN_OPEN_SETTLE)),
  Effect.andThen(flush),
);

it.effect("one edit is sensed once for every screen, and a role taken away takes its record", () =>
  Effect.scoped(
    Effect.gen(function* () {
      yield* seed;
      yield* publishJobs(orgId, rhea, { [meera]: "crew" });
      const id = yield* addJob(orgId, rhea, {
        what: "Paint the hall",
        holder: rhea,
        due: "2026-11-17",
      });
      const input = { orgId, acceptSenses: KIN_PULSE_LATER_SENSES };
      const screens = yield* Effect.forEach([rhea, meera], (who) =>
        Effect.gen(function* () {
          const open = yield* Queue.unbounded<KinOpenEvent>();
          const pulse = yield* Queue.unbounded<KinPulseEvent>();
          yield* Open.subscribe(as(who), input).pipe(
            Stream.runForEach((event) => Queue.offer(open, event)),
            Effect.forkScoped,
          );
          yield* Pulse.subscribe(as(who), { ...input, includeHandled: true }).pipe(
            Stream.runForEach((event) => Queue.offer(pulse, event)),
            Effect.forkScoped,
          );
          const list = yield* Queue.take(open);
          const page = yield* Queue.take(pulse);
          if (list._tag !== "snapshot" || page._tag !== "snapshot")
            return yield* Effect.die(new Error("No first page."));
          return { open, pulse, list: list.read, page: page.read };
        }),
      );
      const shown = Effect.forEach(screens, (screen) =>
        Effect.gen(function* () {
          while ((yield* Queue.size(screen.open)) > 0) {
            const event = yield* Queue.take(screen.open);
            if (event._tag === "changed") screen.list = kinOpenApply(screen.list, event);
          }
          while ((yield* Queue.size(screen.pulse)) > 0) {
            const event = yield* Queue.take(screen.pulse);
            if (event._tag === "changed") screen.page = kinPulseApply(screen.page, event);
          }
          return [JSON.stringify(screen.list), JSON.stringify(screen.page)];
        }),
      ).pipe(Effect.map((all) => all.flat()));
      yield* settle;
      for (const text of yield* shown) assert.include(text, "Paint the hall");

      const sense = vi.spyOn(KinPulse, "sense");
      yield* Effect.addFinalizer(() => Effect.sync(() => sense.mockRestore()));
      yield* TestClock.adjust("3 seconds");
      yield* editJob(orgId, rhea, id, { what: "Paint the hall blue" });
      yield* settle;
      for (const text of yield* shown) assert.include(text, "Paint the hall blue");
      assert.strictEqual(sense.mock.calls.length, 1);

      // A second later, while that read is still shared.
      yield* TestClock.adjust("1 second");
      yield* (yield* SpaceRecords.SpaceRecords).setRoles(orgId, {
        space: "jobs",
        person: meera,
        roles: [],
        by: rhea,
      });
      yield* settle;
      const [ownList, ownPage, herList, herPage] = yield* shown;
      for (const text of [ownList, ownPage]) assert.include(text, "Paint the hall blue");
      for (const text of [herList, herPage]) assert.notInclude(text, "Paint the hall");
    }),
  ).pipe(Effect.provide(layer)),
);

it.effect("four quick edits of a record are one change, with its last title", () =>
  Effect.scoped(
    Effect.gen(function* () {
      yield* seed;
      const events = yield* follow(as(meera));
      const held = yield* snapshotOf(events);
      for (let no = 1; no <= 4; no += 1)
        yield* writeAs(orgId, rhea, [
          { do: "edit", id: "tasks:2", with: { what: `Call the venue v${no}` } },
        ]);
      yield* settle;
      const changed = kinOpenApply(held, yield* changeOf(events));
      assert.isTrue(mentions(changed, "Call the venue v4"));
      yield* TestClock.adjust(RefreshHub.KIN_REFRESH_SETTLE);
      assert.strictEqual(yield* Queue.size(events), 0);
    }),
  ).pipe(Effect.provide(layer)),
);
